import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { SuiClient, getFullnodeUrl } from '@mysten/sui/client';

/**
 * Platform Wallet Service
 * 
 * Quản lý platform wallet để pay gas fees cho deployments
 * 
 * Cơ chế:
 * 1. Platform có một wallet chứa SUI và WAL tokens
 * 2. Khi deploy, site-builder sử dụng wallet này để sign transactions
 * 3. Gas fees (SUI) và storage fees (WAL) được trừ từ platform wallet
 * 
 * Setup:
 * - Set SUI_PRIVATE_KEY trong environment
 * - Fund wallet với SUI và WAL tokens
 * - site-builder sẽ tự động sử dụng wallet này
 */
@Injectable()
export class PlatformWalletService {
  private readonly logger = new Logger(PlatformWalletService.name);
  private readonly privateKey: string;

  constructor(private configService: ConfigService) {
    this.privateKey = this.configService.get('SUI_PRIVATE_KEY') || '';
  }

  /**
   * Get Sui client for a specific network
   */
  private getClient(network: 'testnet' | 'mainnet'): SuiClient {
    const url = getFullnodeUrl(network);
    return new SuiClient({ url });
  }

  /**
   * Get wallet address from private key
   */
  getWalletAddress(network: 'testnet' | 'mainnet'): string | null {
    if (!this.privateKey) {
      return null;
    }

    try {
      // TODO: Implement address derivation from private key
      // const keypair = Ed25519Keypair.fromSecretKey(fromHex(this.privateKey));
      // return keypair.toSuiAddress();
      this.logger.warn('Wallet address derivation not implemented');
      return null;
    } catch (error) {
      this.logger.error(`Failed to get wallet address: ${error.message}`);
      return null;
    }
  }

  /**
   * Check SUI balance
   */
  async checkSUIBalance(network: 'testnet' | 'mainnet'): Promise<{ balance: string; address: string | null }> {
    const address = this.getWalletAddress(network);
    if (!address) {
      return { balance: '0', address: null };
    }

    try {
      const client = this.getClient(network);
      const balance = await client.getBalance({ owner: address });
      
      this.logger.log(`Platform wallet balance (${network}): ${balance.totalBalance} SUI`);
      
      return {
        balance: balance.totalBalance,
        address,
      };
    } catch (error) {
      this.logger.error(`Failed to check SUI balance: ${error.message}`);
      return { balance: '0', address };
    }
  }

  /**
   * Estimate gas cost for deployment
   * 
   * Note: This is a rough estimate. Actual cost depends on:
   * - Number of files/blobs
   * - File sizes
   * - Network congestion
   * - Current gas price
   */
  async estimateDeploymentCost(
    fileCount: number,
    totalSizeBytes: number,
    network: 'testnet' | 'mainnet'
  ): Promise<{ estimatedSUI: string; estimatedWAL: string; note: string }> {
    // Rough estimates (cần điều chỉnh dựa trên thực tế)
    const suiPerTransaction = '0.001'; // ~0.001 SUI per transaction
    const walPerMB = '0.1'; // ~0.1 WAL per MB (example)
    
    const estimatedSUI = (parseFloat(suiPerTransaction) * fileCount).toFixed(6);
    const estimatedWAL = (parseFloat(walPerMB) * (totalSizeBytes / 1024 / 1024)).toFixed(6);

    return {
      estimatedSUI,
      estimatedWAL,
      note: 'These are rough estimates. Actual costs may vary based on network conditions.',
    };
  }

  /**
   * Check if wallet has sufficient balance for deployment
   */
  async hasSufficientBalance(
    estimatedSUI: string,
    estimatedWAL: string,
    network: 'testnet' | 'mainnet'
  ): Promise<{ sufficient: boolean; balance: { sui: string; address: string | null }; error?: string }> {
    const suiBalance = await this.checkSUIBalance(network);
    
    if (!suiBalance.address) {
      return {
        sufficient: false,
        balance: { sui: suiBalance.balance, address: suiBalance.address },
        error: 'Platform wallet not configured. Set SUI_PRIVATE_KEY in environment.',
      };
    }

    const balanceSUI = parseFloat(suiBalance.balance);
    const requiredSUI = parseFloat(estimatedSUI);

    if (balanceSUI < requiredSUI) {
      return {
        sufficient: false,
        balance: { sui: suiBalance.balance, address: suiBalance.address },
        error: `Insufficient SUI balance. Required: ${estimatedSUI}, Available: ${suiBalance.balance}`,
      };
    }

    // TODO: Check WAL balance (cần implement WAL token balance check)
    
    return {
      sufficient: true,
      balance: { sui: suiBalance.balance, address: suiBalance.address },
    };
  }

  /**
   * Get wallet status
   */
  async getWalletStatus(network: 'testnet' | 'mainnet') {
    const address = this.getWalletAddress(network);
    const balance = await this.checkSUIBalance(network);

    return {
      configured: !!this.privateKey,
      address,
      balance: balance.balance,
      network,
      note: this.privateKey 
        ? 'Platform wallet is configured. site-builder will use this wallet for deployments.'
        : 'Platform wallet not configured. Set SUI_PRIVATE_KEY to enable platform-sponsored deployments.',
    };
  }
}


