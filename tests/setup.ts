// Test-only environment. Values are syntactically valid placeholders, not secrets.
process.env["DATABASE_URL"] ??= "postgresql://test:test@localhost:5432/sikia_test";
process.env["NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY"] ??= "pk_test_placeholder";
process.env["CLERK_SECRET_KEY"] ??= "sk_test_placeholder";
process.env["CLERK_WEBHOOK_SECRET"] ??= "whsec_dGVzdC1zaWduaW5nLXNlY3JldC0xMjM0NTY3ODkw";
process.env["DEVICE_TOKEN_HMAC_KEY"] ??= Buffer.alloc(32, 7).toString("base64");
process.env["APP_URL"] ??= "http://localhost:3000";
