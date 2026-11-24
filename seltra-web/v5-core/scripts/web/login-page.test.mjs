import assert from "node:assert/strict";
import test from "node:test";
import { renderLoginPage } from "../../server/src/login_page.ts";

test("Seltra login page preserves the gateway form contract", () => {
  const html = renderLoginPage("data:image/png;base64,TEST", false);

  assert.match(html, /<form method="post" action="\/api\/auth\/login">/);
  assert.match(
    html,
    /<input[^>]*name="email"[^>]*type="email"[^>]*autocomplete="username"[^>]*required/,
  );
  assert.match(
    html,
    /<input[^>]*name="password"[^>]*type="password"[^>]*autocomplete="current-password"[^>]*required/,
  );
  assert.match(html, /src="data:image\/png;base64,TEST"/);
  assert.match(html, /name="seltra"|<span>seltra<\/span>/);
  assert.match(html, /width: min\(100%, 448px\)/);
  assert.match(html, /height: 48px/);
  assert.doesNotMatch(html, /role="alert"/);
});

test("Seltra login page keeps the existing readable credential error", () => {
  const html = renderLoginPage("data:image/png;base64,TEST", true);

  assert.match(
    html,
    /<p class="error" role="alert">Sign in failed\. Check your credentials and try again\.<\/p>/,
  );
});
