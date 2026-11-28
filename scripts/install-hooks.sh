#!/usr/bin/env bash
# Installs a git pre-commit hook that blocks commits containing secrets.
# Run once in each clone: bash scripts/install-hooks.sh  (works in Git Bash on Windows too)
set -e
cd "$(git rev-parse --show-toplevel)"
cat > .git/hooks/pre-commit <<'EOF'
#!/usr/bin/env bash
node scripts/check-secrets.js --staged || { echo "Commit blocked: remove the secret first."; exit 1; }
EOF
chmod +x .git/hooks/pre-commit
echo "Pre-commit secret check installed."
