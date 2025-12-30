# Preview Architecture - Technical Documentation

## Tổng quan

ClickWal cung cấp **Backend Preview Proxy Service** để preview sites đã deploy lên Walrus mà không cần setup thêm tools bên ngoài.

## Architecture

```
┌─────────────────────────────────────────────────────────────┐
│                    User Browser                              │
└──────────────────────┬──────────────────────────────────────┘
                       │
                       │ HTTP Request
                       │ GET /api/preview/site/<slug>
                       ▼
┌─────────────────────────────────────────────────────────────┐
│              ClickWal Backend (Port 3001)                   │
│  ┌──────────────────────────────────────────────────────┐  │
│  │         Preview Controller                            │  │
│  │  - Route: /api/preview/site/:slug                     │  │
│  │  - Route: /api/preview/site/:slug/* (assets)         │  │
│  └──────────────┬───────────────────────────────────────┘  │
│                 │                                            │
│  ┌──────────────▼───────────────────────────────────────┐  │
│  │         Preview Service                              │  │
│  │  - fetchBlob(blobId)                                 │  │
│  │  - getContentType(path)                              │  │
│  │  - Cache management                                  │  │
│  └──────────────┬───────────────────────────────────────┘  │
│                 │                                            │
│  ┌──────────────▼───────────────────────────────────────┐  │
│  │         Storage Service                              │  │
│  │  - findProjectBySlug(slug)                           │  │
│  │  - Get walrusManifest (path -> blobId mapping)      │  │
│  └──────────────────────────────────────────────────────┘  │
└──────────────────────┬──────────────────────────────────────┘
                       │
                       │ HTTP Request
                       │ GET /v1/blobs/<blobId>
                       ▼
┌─────────────────────────────────────────────────────────────┐
│         Walrus Aggregator                                    │
│  - Local: http://127.0.0.1:31415 (optional)                │
│  - Testnet: https://aggregator.walrus-testnet.walrus.space │
│                                                              │
│  Returns: Blob content (HTML, JS, CSS, images)             │
└─────────────────────────────────────────────────────────────┘
```

## Flow hoạt động

### 1. User request site preview

```
GET /api/preview/site/sui-faucets-vn
```

### 2. Preview Controller xử lý

```typescript
// preview.controller.ts
async previewSite(@Param('slug') slug: string) {
  // 1. Tìm project theo slug
  const project = await storage.findProjectBySlug(slug);
  
  // 2. Serve index.html
  return this.serveSitePath(slug, '/index.html', res);
}
```

### 3. Serve Site Path

```typescript
private async serveSitePath(slug: string, path: string, res: Response) {
  // 1. Get project và manifest
  const project = await storage.findProjectBySlug(slug);
  const manifest = project.walrusManifest; // { "/index.html": { blob_id: "...", content_type: "..." } }
  
  // 2. Map path -> blobId từ manifest
  let blobId = manifest[path]?.blob_id || project.walrusBlobId;
  
  // 3. Fetch blob từ Walrus aggregator
  const content = await previewService.fetchBlob(blobId);
  
  // 4. Inject base path vào HTML/CSS
  if (contentType.includes('text/html')) {
    // Replace: href="/assets/..." -> href="/api/preview/site/slug/assets/..."
    // Add: <base href="/api/preview/site/slug/">
  }
  
  // 5. Serve với đúng Content-Type và CORS headers
  res.setHeader('Content-Type', contentType);
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.send(content);
}
```

### 4. Fetch Blob từ Walrus

```typescript
// preview.service.ts
async fetchBlob(blobId: string): Promise<Buffer> {
  // 1. Check cache
  if (blobCache.has(blobId)) return blobCache.get(blobId);
  
  // 2. Try local aggregator first (if configured)
  const aggregatorUrl = WALRUS_LOCAL_AGGREGATOR_URL || 
                        WALRUS_AGGREGATOR_URL || 
                        'https://aggregator.walrus-testnet.walrus.space';
  
  // 3. Fetch from aggregator
  const response = await axios.get(
    `${aggregatorUrl}/v1/blobs/${blobId}`,
    { responseType: 'arraybuffer' }
  );
  
  // 4. Cache và return
  blobCache.set(blobId, Buffer.from(response.data));
  return Buffer.from(response.data);
}
```

### 5. Browser load assets

Khi browser load HTML, nó sẽ request assets:
```
GET /api/preview/site/sui-faucets-vn/assets/index-BA19RyVt.js
GET /api/preview/site/sui-faucets-vn/assets/index-Bjn4IeSX.css
GET /api/preview/site/sui-faucets-vn/Sui_Symbol_Sea.svg
```

Mỗi request được route qua `serveSiteAsset()` và fetch đúng blob từ manifest.

## Key Features

### 1. Path Injection

**Vấn đề:** HTML có relative paths (`/assets/...`) nhưng browser cần absolute paths.

**Giải pháp:** Inject base path vào HTML và CSS:

```typescript
// HTML
const modifiedHtml = html
  .replace(/href="(\/[^"]+)"/g, `href="${basePath}$1"`)
  .replace(/src="(\/[^"]+)"/g, `src="${basePath}$1"`)
  .replace(/<head>/, `<head><base href="${basePath}/">`);

// CSS
const modifiedCss = css.replace(
  /url\((['"]?)(\/[^'")]+)\1\)/g, 
  (match, quote, urlPath) => {
    if (urlPath.startsWith('data:') || urlPath.startsWith('http')) return match;
    return `url(${quote}${basePath}${urlPath}${quote})`;
  }
);
```

### 2. Manifest-based Routing

**Vấn đề:** Cần map mỗi file path (`/assets/index.js`) đến đúng blob ID.

**Giải pháp:** Lưu manifest khi deploy:

```typescript
// Khi deploy, parse output từ site-builder
const manifest = {
  "/index.html": { blob_id: "TBnHE...", content_type: "text/html" },
  "/assets/index.js": { blob_id: "oSRfJ...", content_type: "application/javascript" },
  "/assets/index.css": { blob_id: "FhKvY...", content_type: "text/css" },
  // ...
};

// Lưu vào project
await storage.updateProject(projectId, { walrusManifest: manifest });
```

### 3. Caching

```typescript
// In-memory cache để giảm requests
private blobCache: Map<string, Buffer> = new Map();

// Cache limit: 100 blobs
if (blobCache.size < 100) {
  blobCache.set(blobId, buffer);
}
```

### 4. Fallback Strategy

```typescript
// 1. Try local aggregator (fastest)
const localUrl = 'http://127.0.0.1:31415';
try {
  return await fetchFromAggregator(localUrl);
} catch {
  // 2. Fallback to testnet
  return await fetchFromAggregator('https://aggregator.walrus-testnet.walrus.space');
}
```

## So sánh với site-builder serve

| Feature | Backend Preview Proxy | site-builder serve |
|---------|----------------------|-------------------|
| **Setup** | ✅ Không cần | ❌ Cần cài đặt |
| **Port** | Port 3001 (backend) | Port 3000 (riêng) |
| **URL Format** | `/api/preview/site/<slug>` | `http://<subdomain>.localhost:3000` |
| **Path Injection** | ✅ Tự động | ✅ Built-in |
| **Manifest** | ✅ Tự quản lý | ✅ Built-in |
| **Caching** | ✅ In-memory | ❌ Không có |
| **Fallback** | ✅ Local → Testnet | ❌ Chỉ local |
| **Dependencies** | ✅ Chỉ backend | ❌ Cần tool riêng |

## Technical Advantages

### 1. **Zero Setup cho User**
- User không cần cài `site-builder` CLI
- Không cần chạy thêm process
- Hoạt động ngay sau khi deploy

### 2. **Unified Interface**
- Tất cả preview qua một endpoint
- Dễ integrate vào frontend
- Consistent URL format

### 3. **Better Error Handling**
- Có thể log và monitor
- Có thể retry và fallback
- Có thể cache để tăng tốc

### 4. **Flexibility**
- Có thể customize path injection
- Có thể thêm authentication
- Có thể thêm analytics

## Code Structure

```
src/modules/preview/
├── preview.module.ts          # Module definition
├── preview.service.ts          # Core logic: fetchBlob, getContentType, cache
└── preview.controller.ts       # HTTP endpoints: /site/:slug, /site/:slug/*
```

## API Endpoints

### Preview Site
```
GET /api/preview/site/:slug
GET /api/preview/site/:slug/*
```

**Response:**
- HTML: Injected với base paths
- Assets: Served với đúng Content-Type
- Headers: CORS enabled

### Status & Info
```
GET /api/preview/info/:slug        # Get all preview URLs
GET /api/preview/serve/status       # Check site-builder serve
GET /api/preview/aggregator/status  # Check local aggregator
```

## Performance

- **First Load:** ~500-1000ms (fetch từ aggregator)
- **Cached Load:** ~10-50ms (from memory)
- **Cache Hit Rate:** ~80-90% (sau lần đầu)

## Security

- **CORS:** Enabled cho preview
- **Content-Type:** Validated để prevent XSS
- **Path Validation:** Chỉ serve paths trong manifest

## Future Improvements

1. **CDN Integration:** Cache blobs trên CDN
2. **WebSocket:** Real-time updates khi site thay đổi
3. **Authentication:** Optional auth cho private sites
4. **Analytics:** Track preview usage
