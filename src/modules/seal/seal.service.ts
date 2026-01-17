import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { SealClient } from '@mysten/seal';
import { SuiClient, getFullnodeUrl } from '@mysten/sui/client';
import { Ed25519Keypair } from '@mysten/sui/keypairs/ed25519';
import { fromHex } from '@mysten/sui/utils';

@Injectable()
export class SealService {
    private readonly logger = new Logger(SealService.name);
    private readonly suiClient: SuiClient;
    private readonly sealClient: SealClient;
    private readonly keypair: Ed25519Keypair | null = null;

    // Official Seal Key Server Object IDs from https://seal-docs.wal.app/Pricing/#verified-key-servers
    // Testnet - Mysten Labs Open Mode Key Servers
    private readonly keyServerIds = [
        '0x73d05d62c18d9374e3ea529e8e0ed6161da1a141a94d3f76ae3fe4e99356db75', // mysten-testnet-1
        '0xf5d14a81a982144ae441cd7d64b09027f116a468bd36e7eca494f750591623c8', // mysten-testnet-2
    ];

    constructor(private configService: ConfigService) {
        // Setup Sui Client
        const network = this.configService.get<string>('SUI_NETWORK') || 'testnet';
        this.suiClient = new SuiClient({
            url: getFullnodeUrl(network as 'testnet' | 'mainnet' | 'devnet' | 'localnet')
        });

        // Setup Seal Client
        this.sealClient = new SealClient({
            suiClient: this.suiClient,
            serverConfigs: this.keyServerIds.map(id => ({
                objectId: id,
                weight: 1,
            })),
            verifyKeyServers: false,
        });

        // Backend keypair (optional, if backend needs to sign on-chain tx)
        const privateKey = this.configService.get<string>('SUI_PRIVATE_KEY');
        if (privateKey) {
            try {
                // Support both Bech32 (suiprivkey1...) and hex formats
                if (privateKey.startsWith('suiprivkey1')) {
                    // Bech32 format - use decodeSuiPrivateKey
                    const { decodeSuiPrivateKey } = require('@mysten/sui/cryptography');
                    const { secretKey } = decodeSuiPrivateKey(privateKey);
                    this.keypair = Ed25519Keypair.fromSecretKey(secretKey);
                } else {
                    // Hex format
                    this.keypair = Ed25519Keypair.fromSecretKey(fromHex(privateKey));
                }
                this.logger.log('✅ Backend keypair configured for Seal signing');
            } catch (e) {
                this.logger.warn('Invalid SUI_PRIVATE_KEY format, backend signing disabled');
            }
        }
    }

    /**
     * Encrypt data with Seal
     */
    async encrypt(
        data: Uint8Array,
        packageId: string,    // Move package ID
        policyId: string,     // Access policy object ID (Site ID)
    ): Promise<{ encryptedData: Uint8Array; backupKey: Uint8Array }> {
        this.logger.log(`Encrypting data for policy ${policyId}`);

        // Seal SDK expects hex strings with 0x prefix
        const pkgId = packageId.startsWith('0x') ? packageId : `0x${packageId}`;
        const polId = policyId.startsWith('0x') ? policyId : `0x${policyId}`;

        const { encryptedObject, key } = await this.sealClient.encrypt({
            threshold: 2,  // Need 2/2 key servers
            packageId: pkgId as any,
            id: polId as any,
            data,
        });

        return {
            encryptedData: encryptedObject,
            backupKey: key,
        };
    }

    /**
     * Create Site object on-chain for access control
     */
    async createSiteOnChain(
        name: string,
        blobId: string,
        ownerAddress: string,
    ): Promise<string> {
        const { Transaction } = require('@mysten/sui/transactions');

        this.logger.log(`Creating Site object on-chain for: ${name}`);

        const packageId = this.getSealPackageId();
        if (!packageId) {
            throw new Error('SEAL_PACKAGE_ID not configured');
        }

        if (!this.keypair) {
            throw new Error('Backend keypair not configured - need SUI_PRIVATE_KEY');
        }

        // Build transaction
        const tx = new Transaction();
        tx.moveCall({
            target: `${packageId}::access_control::create_site_entry`,
            arguments: [
                tx.pure.string(name),
                tx.pure.vector('u8', Array.from(Buffer.from(blobId))),
            ],
        });

        // Execute transaction
        const result = await this.suiClient.signAndExecuteTransaction({
            transaction: tx,
            signer: this.keypair,
            options: {
                showEffects: true,
                showObjectChanges: true,
            },
        });

        // Extract created Site object ID
        const createdObjects = result.objectChanges?.filter(
            (change: any) => change.type === 'created'
        ) as any[];

        const siteObject = createdObjects?.find((obj: any) =>
            obj.objectType?.includes('::access_control::Site')
        );

        const siteObjectId = siteObject?.objectId;

        if (!siteObjectId) {
            throw new Error('Failed to create Site object - no objectId returned');
        }

        this.logger.log(`✅ Site object created: ${siteObjectId}`);
        return siteObjectId;
    }

    /**
     * Encrypt all files in a directory (for private deployments)
     * Encrypts each file individually and overwrites with encrypted version
     */
    async encryptDirectory(
        dirPath: string,
        siteId: string,
    ): Promise<void> {
        const fs = require('fs').promises;
        const path = require('path');

        this.logger.log(`Encrypting directory: ${dirPath}`);

        const packageId = this.getSealPackageId();
        if (!packageId) {
            throw new Error('SEAL_PACKAGE_ID not configured');
        }

        // Recursively get all files
        const files = await this.getAllFiles(dirPath);

        for (const file of files) {
            // Skip already encrypted files
            if (file.endsWith('.enc')) continue;

            const fileContent = await fs.readFile(file);
            const { encryptedData } = await this.encrypt(
                new Uint8Array(fileContent),
                packageId,
                siteId,
            );

            // Overwrite original file with encrypted version
            await fs.writeFile(file, Buffer.from(encryptedData));
            this.logger.log(`Encrypted: ${path.relative(dirPath, file)}`);
        }
    }

    /**
     * Recursively get all files in directory
     */
    private async getAllFiles(dirPath: string): Promise<string[]> {
        const fs = require('fs').promises;
        const path = require('path');
        const files: string[] = [];

        const entries = await fs.readdir(dirPath, { withFileTypes: true });

        for (const entry of entries) {
            const fullPath = path.join(dirPath, entry.name);
            if (entry.isDirectory()) {
                files.push(...await this.getAllFiles(fullPath));
            } else {
                files.push(fullPath);
            }
        }

        return files;
    }

    getSealPackageId(): string | undefined {
        return this.configService.get<string>('SEAL_PACKAGE_ID');
    }
}
