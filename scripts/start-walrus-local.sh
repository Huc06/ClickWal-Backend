#!/bin/bash

# Start local Walrus daemon (aggregator + publisher)
# This allows previewing testnet sites locally

WALRUS_WALLETS_DIR=~/.config/walrus/publisher-wallets
mkdir -p "$WALRUS_WALLETS_DIR"

echo "🚀 Starting local Walrus daemon (TESTNET)..."
echo "📁 Wallets directory: $WALRUS_WALLETS_DIR"
echo "🌐 Network: testnet"
echo ""
echo "Aggregator: http://127.0.0.1:31415"
echo "Publisher: http://127.0.0.1:31416"
echo ""
echo "Press Ctrl+C to stop"
echo ""

walrus daemon \
  --bind-address "127.0.0.1:31415" \
  --sub-wallets-dir "$WALRUS_WALLETS_DIR" \
  --n-clients 2 \
  --context testnet
