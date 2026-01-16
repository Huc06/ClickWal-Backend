#!/bin/bash

# Test script to verify watch mode doesn't reload on data/ changes

echo "🧪 Testing watch mode ignore for data/ directory..."
echo ""

# Wait for backend to start
echo "⏳ Waiting for backend to start..."
sleep 3

# Get current process ID
NEST_PID=$(pgrep -f "nest start --watch")
echo "📍 Backend PID: $NEST_PID"
echo ""

# Make a change to data/storage.json
echo "✏️  Modifying data/storage.json..."
echo '{"test": "modified at '$(date +%s)'"}' > data/test-watch.json
sleep 2

# Check if process restarted (PID changed)
NEW_PID=$(pgrep -f "nest start --watch")

if [ "$NEST_PID" = "$NEW_PID" ]; then
  echo "✅ SUCCESS: Backend did NOT reload (PID unchanged: $NEST_PID)"
  rm -f data/test-watch.json
  exit 0
else
  echo "❌ FAIL: Backend reloaded (PID changed: $NEST_PID → $NEW_PID)"
  rm -f data/test-watch.json
  exit 1
fi
