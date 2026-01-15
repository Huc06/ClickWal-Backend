# ClickWal Backend

Backend API server for ClickWal - **Fully Decentralized** deploy to Walrus.

## 🌐 Architecture

**No Database!** Data is stored on:
- **Memory** - For fast access during runtime
- **Walrus** - Decentralized storage for persistence

```
┌─────────────────────────────────────────┐
│            ClickWal Backend              │
├─────────────────────────────────────────┤
│  In-Memory Cache                         │
│  ├── Users                              │
│  ├── Projects                           │
│  └── Deployments                        │
├─────────────────────────────────────────┤
│  Walrus Storage (Decentralized)         │
│  └── User data blobs                    │
└─────────────────────────────────────────┘
```

## Tech Stack

- **NestJS** - Node.js framework
- **Walrus** - Decentralized storage (No PostgreSQL!)
- **Passport** - GitHub OAuth + JWT
- **Swagger** - API Documentation

## Project Structure

```
src/
├── common/
│   └── storage/         # Walrus-based storage service
├── modules/
│   ├── auth/           # GitHub OAuth & JWT
│   ├── projects/       # Project CRUD
│   ├── deployments/    # Build & Deploy to Walrus Sites
│   └── webhooks/       # GitHub webhooks
├── app.module.ts
└── main.ts
```

## Getting Started

### Prerequisites

- Node.js 18+
- pnpm

### Installation

```bash
# Install dependencies
pnpm install

# Start development server
pnpm dev
```

### Environment Variables

Create `.env` file:

```env
# App
PORT=3001

# JWT (required for auth)
JWT_SECRET=your-secret-key

# GitHub OAuth (required for login)
GITHUB_CLIENT_ID=xxx
GITHUB_CLIENT_SECRET=xxx
GITHUB_CALLBACK_URL=http://localhost:3001/api/auth/github/callback

# Walrus Testnet (optional - has defaults)
WALRUS_PUBLISHER_URL=https://publisher.walrus-testnet.walrus.space
WALRUS_AGGREGATOR_URL=https://aggregator.walrus-testnet.walrus.space
WALRUS_LOCAL_AGGREGATOR_URL=http://127.0.0.1:31415  # For local testing

# Walrus Mainnet (optional - for mainnet deployments)
WALRUS_PUBLISHER_URL_MAINNET=https://publisher.walrus-mainnet.walrus.space
WALRUS_AGGREGATOR_URL_MAINNET=https://aggregator.walrus-mainnet.walrus.space

# Sui Network (default network for site-builder)
SUI_NETWORK=testnet

# Sui Private Key (required for deployments and SuiNS domain attachment)
# Platform wallet sẽ được sử dụng để pay gas fees (SUI) và storage fees (WAL)
# site-builder sẽ tự động sử dụng wallet này để sign transactions
SUI_PRIVATE_KEY=your_private_key_here

# Note: Nếu không set SUI_PRIVATE_KEY, site-builder sẽ sử dụng Sui CLI config
# (~/.sui/sui_config/sui.keystore) nếu có

# Frontend URL
FRONTEND_URL=http://localhost:5175
```

## API Endpoints

### Auth
- `GET /api/auth/github` - Start GitHub OAuth
- `GET /api/auth/github/callback` - OAuth callback
- `GET /api/auth/me` - Get current user

### Projects
- `POST /api/projects` - Create project
- `GET /api/projects` - List projects
- `GET /api/projects/:id` - Get project
- `PUT /api/projects/:id` - Update project
- `DELETE /api/projects/:id` - Delete project

### Deployments
- `POST /api/deployments` - Create deployment (triggers build & deploy)
- `GET /api/deployments` - List deployments
- `GET /api/deployments/:id` - Get deployment
- `POST /api/deployments/:id/cancel` - Cancel deployment

### Webhooks
- `POST /api/webhooks/github` - GitHub push webhook

### Preview (Backend Preview Proxy Service)
- `GET /api/preview/info/:slug` - Get preview URLs for a project
- `GET /api/preview/blob/:blobId` - Fetch blob content directly
- `GET /api/preview/site/:slug` - **Backend Preview Proxy** - Preview full site (index.html)
- `GET /api/preview/site/:slug/*` - **Backend Preview Proxy** - Serve site assets (JS, CSS, images)
- `GET /api/preview/serve/status` - Check site-builder serve status

**Backend Preview Proxy Service** là gì?
- Một proxy service chạy trên backend để preview sites đã deploy lên Walrus
- Tự động fetch blobs từ Walrus aggregator và serve với đúng paths
- Inject base paths vào HTML/CSS để assets load đúng
- **Hoạt động ngay lập tức**, không cần chạy `site-builder serve`
- URL format: `http://localhost:3001/api/preview/site/<project-slug>`

## 📚 API Documentation

Swagger UI: `http://localhost:3001/docs`

## 📖 Technical Documentation

Xem chi tiết về Preview Architecture:
- [Preview Architecture Documentation](./docs/PREVIEW_ARCHITECTURE.md)

## 🧪 Testing Walrus Sites Locally

### Option 1: Local Walrus Aggregator (Recommended)

Start a local Walrus aggregator to preview testnet sites:

```bash
# Start aggregator only (read-only, no wallet needed)
./scripts/start-walrus-aggregator-only.sh
```

This starts an aggregator on `http://127.0.0.1:31415` that can fetch blobs from Walrus testnet.

Then preview your site using **Backend Preview Proxy**:
```
http://localhost:3001/api/preview/site/<project-slug>
```

**Backend Preview Proxy** sẽ:
1. Fetch HTML từ Walrus aggregator
2. Inject base paths vào HTML/CSS
3. Serve tất cả assets (JS, CSS, images) với đúng paths
4. Hoạt động ngay lập tức, không cần setup thêm

### Option 2: Full Local Daemon

If you need to upload blobs locally (requires Sui wallet with SUI/WAL):

```bash
# Start full daemon (aggregator + publisher)
./scripts/start-walrus-local.sh
```

**Requirements:**
- Sui wallet configured (`~/.sui/sui_config/client.yaml`)
- Wallet has SUI and WAL tokens on testnet
- Wallet address set in `~/.config/walrus/client_config.yaml`

### Option 3: site-builder serve (Optional)

**Note:** Backend Preview Proxy (Option 1) works immediately without this!

If you want to use the official `site-builder serve` tool:

```bash
# Option A: If site-builder is installed
site-builder serve

# Option B: Using npx (recommended - no installation needed)
npx -y @mysten/walrus-sites serve
```

Then visit: `http://<subdomain>.localhost:3000`

**Or use the API to start it:**
```bash
# Start via API
curl -X POST http://localhost:3001/api/preview/serve/start

# Check status
curl http://localhost:3001/api/preview/serve/status
```

### Environment Variables for Local Testing

Add to `.env`:

```env
# Use local aggregator if available
WALRUS_LOCAL_AGGREGATOR_URL=http://127.0.0.1:31415

# Or force testnet
WALRUS_AGGREGATOR_URL=https://aggregator.walrus-testnet.walrus.space

# For mainnet deployments
SUI_NETWORK=mainnet
WALRUS_AGGREGATOR_URL_MAINNET=https://aggregator.walrus-mainnet.walrus.space
WALRUS_PUBLISHER_URL_MAINNET=https://publisher.walrus-mainnet.walrus.space
SUI_PRIVATE_KEY=your_mainnet_private_key
```

## Data Flow

```
1. User logs in with GitHub
2. Creates project (stored in memory + can sync to Walrus)
3. Triggers deployment:
   - Clone repo from GitHub
   - Run build command
   - Upload to Walrus Sites
   - Return Walrus site URL (e.g., https://xxx.walrus.site)
4. User data can be saved to Walrus for persistence
```

## Decentralized Storage

```typescript
// Save user data to Walrus
await storage.saveToWalrus(userId);

// Load user data from Walrus
await storage.loadFromWalrus(blobId);
```

## License

MIT
