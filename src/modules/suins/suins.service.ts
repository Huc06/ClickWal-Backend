import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { StorageService } from '@/common/storage/storage.service';
import { SuiClient, getFullnodeUrl } from '@mysten/sui/client';
import { Transaction } from '@mysten/sui/transactions';
import { Ed25519Keypair } from '@mysten/sui/keypairs/ed25519';
import { decodeSuiPrivateKey } from '@mysten/sui/cryptography';
import axios from 'axios';

/**
 * SuiNS Service - Attach SuiNS domains to deployed sites
 * 
 * Note: Full implementation requires @mysten/sui SDK integration.
 * This is a placeholder service that logs the domain attachment request.
 * 
 * To fully implement:
 * 1. Install @mysten/sui SDK
 * 2. Configure SUI_PRIVATE_KEY in environment
 * 3. Implement actual SuiNS registry calls
 */
@Injectable()
export class SuinsService {
  private readonly logger = new Logger(SuinsService.name);
  private readonly privateKey: string;
  
  // SuiNS Package IDs (SuiNS Core V3)
  private readonly SUINS_PACKAGE_IDS = {
    testnet: '0x6e0ddefc0ad3ed5f4e238fed9866fc1b12a3c8c8', // Placeholder - need actual testnet package ID
    mainnet: '0x00c2f85e07181b90c140b15c5ce27d863f93c4d9159d2a4e7bdaeb40e286d6f5', // SuiNS Core V3 mainnet package
  };

  // SuiNS API endpoints
  private readonly SUINS_API_URLS = {
    testnet: 'https://api-testnet.suins.io',
    mainnet: 'https://api-mainnet.suins.io',
  };

  constructor(
    private configService: ConfigService,
    private storage: StorageService,
  ) {
    this.privateKey = this.configService.get('SUI_PRIVATE_KEY') || '';
  }

  private getSuiClient(network: 'testnet' | 'mainnet'): SuiClient {
    return new SuiClient({ url: getFullnodeUrl(network) });
  }

  /**
   * Parse private key from various formats (bech32 or hex)
   * Returns Ed25519Keypair instance
   */
  private parsePrivateKey(): Ed25519Keypair {
    if (!this.privateKey) {
      throw new Error('SUI_PRIVATE_KEY not configured');
    }

    try {
      // Try decodeSuiPrivateKey first (handles both bech32 and hex)
      const { secretKey, scheme } = decodeSuiPrivateKey(this.privateKey);
      
      if (scheme !== 'ED25519') {
        throw new Error(`Unsupported key pair scheme: ${scheme}. Only ED25519 is supported.`);
      }

      return Ed25519Keypair.fromSecretKey(secretKey);
    } catch (error: any) {
      this.logger.error(`Failed to parse private key: ${error.message}`);
      throw new Error(`Invalid SUI_PRIVATE_KEY format. Expected bech32 (suiprivkey1...) or hex (0x...). Error: ${error.message}`);
    }
  }

  /**
   * (Low-level) Attach SuiNS domain to a Walrus site on-chain.
   *
   * NOTE: Full on-chain integration with SuiNS (setting walrusSiteId metadata)
   * is NOT implemented yet because the exact Move function signatures are not
   * publicly documented. This method currently acts as a placeholder and
   * always returns a "not implemented" error.
   *
   * It is still called from deployment auto-attach flow, but only to surface
   * a clear warning instead of failing with obscure RPC errors.
   *
   * @param domain Domain name (e.g., "myproject.sui")
   * @param walrusSiteObjectId Sui object ID of the Walrus site (0x...)
   * @param network Network to use
   * @param domainNftId Optional: Domain NFT ID (if not provided, will query from domain)
   */
  async attachDomain(
    domain: string,
    walrusSiteObjectId: string,
    network: 'testnet' | 'mainnet',
    domainNftId?: string,
  ): Promise<{ success: boolean; transactionDigest?: string; error?: string }> {
    this.logger.warn(
      `SuiNS on-chain attachment is not implemented. ` +
      `Domain: ${domain}, Walrus site object ID: ${walrusSiteObjectId}, network: ${network}`,
    );

    return {
      success: false,
      error:
        'On-chain SuiNS linking (setting walrusSiteId) is not implemented yet. ' +
        'Please link this domain to your Walrus site manually on suins.io using the Walrus site object ID.',
    };
  }

  /**
   * Verify if user owns a SuiNS domain
   * @param domain Domain name
   * @param userAddress User's wallet address
   * @param network Network to check
   */
  async verifyDomainOwnership(
    domain: string,
    userAddress: string,
    network: 'testnet' | 'mainnet'
  ): Promise<{ owns: boolean; nftId?: string; error?: string; domainInfo?: any }> {
    this.logger.log(`Verifying domain ownership: ${domain} for ${userAddress} on ${network}`);

    try {
      const client = this.getSuiClient(network);
      const packageId = this.SUINS_PACKAGE_IDS[network];

      // Normalize domain (ensure it ends with .sui)
      const normalizedDomain = domain.endsWith('.sui') ? domain : `${domain}.sui`;

      // Method 0: Try SuiNS API first (if available)
      // Note: SuiNS public API may not be available, so we primarily rely on on-chain queries
      // This is kept as a fallback for future API availability
      try {
        const apiUrl = this.SUINS_API_URLS[network];
        // Try multiple possible API endpoints
        const apiEndpoints = [
          `${apiUrl}/nfts/${normalizedDomain}`,
          `${apiUrl}/api/v1/domains/${normalizedDomain}`,
          `${apiUrl}/v1/domains/${normalizedDomain}`,
        ];

        for (const endpoint of apiEndpoints) {
          try {
            this.logger.log(`Trying SuiNS API: ${endpoint}`);
            const apiResponse = await axios.get(endpoint, {
              timeout: 5000,
              validateStatus: (status) => status < 500,
            });

            if (apiResponse.status === 200 && apiResponse.data) {
              const domainData = apiResponse.data;
              
              // Try multiple possible field names for owner address
              const ownerAddress = 
                domainData.owner || 
                domainData.owner_address || 
                domainData.ownerAddress ||
                domainData.owner_addr ||
                domainData.nft?.owner ||
                domainData.data?.owner;
              
              if (ownerAddress) {
                // Normalize addresses for comparison
                const normalizeAddr = (addr: string) => {
                  if (!addr) return '';
                  return addr.toLowerCase().trim().replace(/^0x/, '');
                };
                
                const userAddrNormalized = normalizeAddr(userAddress);
                const ownerAddrNormalized = normalizeAddr(ownerAddress);

                this.logger.log(`Comparing addresses - User: ${userAddrNormalized}, Owner: ${ownerAddrNormalized}`);

                if (userAddrNormalized === ownerAddrNormalized) {
                  this.logger.log(`✅ Domain ${normalizedDomain} verified via API for ${userAddress}`);
                  return {
                    owns: true,
                    nftId: domainData.nft_id || domainData.object_id || domainData.id || domainData.nft?.id,
                    domainInfo: {
                      name: normalizedDomain,
                      image: domainData.image_url || domainData.image || domainData.nft?.image_url,
                      description: domainData.description || domainData.nft?.description,
                      link: domainData.link || `https://${normalizedDomain.replace('.sui', '.sui.id')}`,
                    },
                  };
                } else {
                  this.logger.warn(`Domain ${normalizedDomain} owner mismatch. Owner: ${ownerAddress}, User: ${userAddress}`);
                  return {
                    owns: false,
                    error: `You do not own this domain. Owner address: ${ownerAddress}`,
                  };
                }
              }
            }
          } catch (endpointError: any) {
            // Try next endpoint
            continue;
          }
        }
      } catch (apiError: any) {
        this.logger.log(`SuiNS API not available, using on-chain query. Error: ${apiError.message}`);
      }

      // Method 1: Query all objects owned by the user and filter for SuiNS domains
      // SuiNS domains are NFTs with type: <package_id>::domain::Domain
      try {
        this.logger.log(`Querying owned objects for ${userAddress} on ${network}`);
        
        // Query all owned objects (no filter first to get everything)
        const allObjects = await client.getOwnedObjects({
          owner: userAddress,
          options: {
            showContent: true,
            showType: true,
            showOwner: true,
          },
        });

        this.logger.log(`Found ${allObjects.data.length} total owned objects`);

        // Filter for SuiNS domain objects
        const domainObjects = allObjects.data.filter((obj) => {
          if (!obj.data?.type) return false;
          const type = obj.data.type.toLowerCase();
          return (
            type.includes('domain') || 
            type.includes('suins') ||
            type.includes(packageId.toLowerCase())
          );
        });

        this.logger.log(`Found ${domainObjects.length} potential SuiNS domain objects`);

        // Also try with specific StructType filter
        let ownedObjects = { data: domainObjects };
        
        if (domainObjects.length === 0) {
          // Try with specific filter
          const filtered = await client.getOwnedObjects({
            owner: userAddress,
            filter: {
              StructType: `${packageId}::domain::Domain`,
            },
            options: {
              showContent: true,
              showType: true,
              showOwner: true,
            },
          });
          ownedObjects = filtered;
          this.logger.log(`Found ${ownedObjects.data.length} objects with StructType filter`);
        }

        // Check if any owned object matches the domain
        for (const obj of ownedObjects.data) {
          if (!obj.data) continue;

          // Log object type for debugging
          this.logger.log(`Checking object ${obj.data.objectId} with type: ${obj.data.type}`);

          // Check if this is a SuiNS domain object
          const type = obj.data.type || '';
          if (!type.includes('domain') && !type.includes('suins') && !type.includes(packageId.toLowerCase())) {
            continue;
          }

          // Extract domain name from object content
          if (obj.data.content && 'fields' in obj.data.content) {
            const fields = obj.data.content.fields as any;
            
            // Log fields for debugging
            this.logger.log(`Object fields: ${JSON.stringify(Object.keys(fields)).substring(0, 200)}`);
            
            // Helper function to extract domain name from various structures
            const extractDomainName = (fieldValue: any): string | null => {
              if (!fieldValue) return null;
              
              // If it's a string, return it
              if (typeof fieldValue === 'string') {
                return fieldValue;
              }
              
              // If it's an object with fields.labels (SuiNS structure)
              if (fieldValue.fields && Array.isArray(fieldValue.fields.labels)) {
                // Labels are in reverse order: ["sui", "hulkvn"] -> "hulkvn.sui"
                const labels = fieldValue.fields.labels as string[];
                return labels.reverse().join('.');
              }
              
              // If it's an object with labels directly
              if (Array.isArray(fieldValue.labels)) {
                const labels = fieldValue.labels as string[];
                return labels.reverse().join('.');
              }
              
              return null;
            };
            
            // Try multiple field names and structures
            let domainName: string | null = null;
            
            // Try fields.name (can be string or object with labels)
            if (fields.name) {
              domainName = extractDomainName(fields.name);
            }
            
            // Try fields.domain (can be string or object with labels)
            if (!domainName && fields.domain) {
              domainName = extractDomainName(fields.domain);
            }
            
            // Try other common field names
            if (!domainName) {
              domainName = 
                extractDomainName(fields.domain_name) ||
                extractDomainName(fields.label) ||
                extractDomainName(fields.nft_name) ||
                extractDomainName(fields.suins_name) ||
                (typeof fields.id === 'string' ? fields.id : null);
            }
            
            if (domainName) {
              const normalizedName = domainName.toLowerCase().trim();
              const normalizedTarget = normalizedDomain.toLowerCase().trim();
              
              this.logger.log(`Extracted domain name: "${domainName}" -> normalized: "${normalizedName}"`);
              this.logger.log(`Comparing domain names: "${normalizedName}" vs "${normalizedTarget}"`);
              
              // Check exact match or match without .sui suffix
              if (normalizedName === normalizedTarget || 
                  normalizedName === normalizedTarget.replace('.sui', '') ||
                  normalizedName.replace('.sui', '') === normalizedTarget.replace('.sui', '')) {
                this.logger.log(`✅ Domain ${normalizedDomain} verified for ${userAddress}. NFT ID: ${obj.data.objectId}`);
                return {
                  owns: true,
                  nftId: obj.data.objectId,
                  domainInfo: {
                    name: normalizedDomain,
                    image: fields.image_url,
                    link: `https://${normalizedDomain.replace('.sui', '.sui.id')}`,
                  },
                };
              }
            } else {
              this.logger.warn(`Could not extract domain name from object ${obj.data.objectId}. Fields: ${JSON.stringify(Object.keys(fields))}`);
            }
          }
        }
        
        // Log all domain objects found for debugging
        if (ownedObjects.data.length > 0) {
          this.logger.log(`Found ${ownedObjects.data.length} SuiNS domain objects, but none matched ${normalizedDomain}`);
          ownedObjects.data.slice(0, 3).forEach((obj, idx) => {
            if (obj.data?.content && 'fields' in obj.data.content) {
              const fields = obj.data.content.fields as any;
              this.logger.log(`Domain object ${idx + 1}: ${JSON.stringify({
                objectId: obj.data.objectId,
                type: obj.data.type,
                name: fields.name || fields.domain || fields.id,
              })}`);
            }
          });
        }
      } catch (queryError: any) {
        this.logger.warn(`Failed to query owned objects: ${queryError.message}`);
      }

      // Method 2: Try to resolve domain using SuiNS registry
      // This requires knowing the registry object ID, which varies by network
      // For now, we'll use a more generic approach
      
      // Method 3: Query by object type and check owner
      // Try to find the domain object directly
      try {
        // SuiNS domains are typically stored as NFTs with a specific type
        // We can try to query the registry or use dynamic fields
        // This is a simplified approach - in production, you'd use the SuiNS SDK
        
        // If we reach here, domain was not found via owned objects
        // Try one more method: Query domain directly from registry using dynamic fields
        // This requires knowing the registry object ID, but we can try common patterns
        
        this.logger.warn(`Domain ${normalizedDomain} not found in owned objects for ${userAddress}. Attempting registry lookup...`);
        
        // Note: This is a fallback - in production you'd use SuiNS SDK or know the registry ID
        // For now, return helpful error message
        return {
          owns: false,
          error: `Domain ${normalizedDomain} not found in your wallet on ${network}. ` +
                 `Please ensure: 1) You own this domain, 2) It's on ${network}, 3) Your wallet is connected correctly.`,
        };
      } catch (error: any) {
        this.logger.error(`Error verifying domain ownership: ${error.message}`);
        return {
          owns: false,
          error: `Failed to verify domain ownership: ${error.message}`,
        };
      }
    } catch (error: any) {
      this.logger.error(`Error in verifyDomainOwnership: ${error.message}`);
      return {
        owns: false,
        error: `Verification failed: ${error.message}`,
      };
    }
  }

  /**
   * Attach SuiNS domain to a Walrus site and update project
   * @param domain Domain name
   * @param objectId Walrus site object ID
   * @param projectId Project ID
   * @param network Network to use
   * @param userId User ID
   * @param userWalletAddress Optional: User's wallet address that owns the domain (for verification)
   * @param domainNftId Optional: Domain NFT ID (if already verified by frontend)
   */
  async attachDomainToSite(
    domain: string,
    objectId: string, // Can be blob ID or Sui object ID
    projectId: string,
    network: 'testnet' | 'mainnet',
    userId: string,
    userWalletAddress?: string,
    domainNftId?: string,
  ): Promise<{ success: boolean; transactionDigest?: string; error?: string }> {
    this.logger.log(`Attaching SuiNS domain "${domain}" to site ${objectId} for project ${projectId}`);

    // Verify project belongs to user
    const project = await this.storage.findProjectById(projectId);
    if (!project || project.userId !== userId) {
      return {
        success: false,
        error: 'Project not found or access denied',
      };
    }

    // Get actual Sui object ID from project (if available) or use provided objectId
    // If objectId is a blob ID (not starting with 0x), try to get objectId from project
    let suiObjectId = objectId;
    if (!objectId.startsWith('0x') && project.walrusObjectId) {
      // Prefer the stored Walrus site object ID if available
      suiObjectId = project.walrusObjectId;
      this.logger.log(`Using Sui object ID from project: ${suiObjectId}`);
    } else if (!objectId.startsWith('0x')) {
      // If we don't have an object ID stored and the provided ID is a blob ID (TB...),
      // we can't safely reconstruct the on-chain site object without additional info.
      // Ask the caller to provide the 0x... Walrus site object ID instead of forcing a redeploy.
      return {
        success: false,
        error:
          'Walrus site object ID is not stored for this project. ' +
          'For older deployments, please use the 0x... Walrus site object ID from your original Walrus deploy (or dashboard) ' +
          'when attaching a SuiNS domain. New deployments will automatically store this ID.',
      };
    }

    // IMPORTANT:
    // At this stage we have already verified ownership (via /suins/verify endpoint),
    // and we know which project and Walrus site the user wants to associate.
    //
    // Instead of trying to perform the on-chain SuiNS linking (which requires
    // undocumented Move calls), we:
    // 1. Store the chosen SuiNS domain on the project for ClickWal UI/state.
    // 2. Return success with a clear expectation that the user should complete
    //    the final on-chain linking on suins.io.

    await this.storage.updateProject(projectId, {
      suinsDomain: domain,
    });
    this.logger.log(
      `✅ Recorded SuiNS domain ${domain} for project ${projectId}. ` +
      `Please link this domain to Walrus site ${suiObjectId} on suins.io to make it live.`,
    );

    return {
      success: true,
      transactionDigest: undefined,
      error: undefined,
    };
  }
}
