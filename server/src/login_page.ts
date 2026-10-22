export function renderLoginPage(
  iconDataUrl: string,
  hasError: boolean,
): string {
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <meta name="color-scheme" content="dark">
    <title>Sign in · Seltra</title>
    <style>
      :root { color-scheme: dark; font-family: Inter, Geist, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; }
      * { box-sizing: border-box; }
      body {
        min-width: 320px; min-height: 100vh; margin: 0; padding: 24px 16px;
        display: grid; place-items: center; overflow-x: hidden; color: #f1f6f3;
        background: #030806;
        background-image: radial-gradient(ellipse 65% 72% at 92% 0%, rgba(17, 131, 83, .43), transparent 72%),
          radial-gradient(ellipse 70% 60% at 50% 100%, rgba(0, 55, 35, .5), transparent 78%),
          linear-gradient(135deg, #020504 0%, #06100b 54%, #061a11 100%);
      }
      .layout { width: min(100%, 448px); display: grid; gap: 22px; }
      .brand { display: flex; justify-content: center; align-items: center; gap: 10px; color: #f4f8f5; text-decoration: none; }
      .brand img { width: 40px; height: 40px; display: block; border-radius: 13px; box-shadow: 0 0 24px rgba(31, 173, 111, .12); }
      .brand span { font-family: "Geist Mono", ui-monospace, monospace; font-size: 22px; line-height: 1; font-weight: 650; letter-spacing: -.055em; }
      .card {
        padding: 36px 36px 38px; border: 1px solid rgba(150, 185, 164, .13); border-radius: 26px;
        background: linear-gradient(145deg, rgba(17, 29, 22, .93), rgba(7, 20, 14, .89));
        box-shadow: 0 30px 90px rgba(0, 0, 0, .34), inset 0 1px rgba(255, 255, 255, .025);
        backdrop-filter: blur(18px);
      }
      h1 { margin: 0; color: #f2f5f3; font-size: clamp(24px, 4vw, 31px); line-height: 1.25; font-weight: 650; letter-spacing: -.035em; }
      .intro { max-width: 32rem; margin: 8px 0 24px; color: #9ba69f; font-size: 15px; line-height: 1.5; }
      .field { display: grid; gap: 6px; margin-top: 12px; }
      label { color: #d6ded9; font-size: 13px; font-weight: 550; }
      input {
        width: 100%; height: 48px; padding: 0 14px; border: 1px solid rgba(156, 173, 162, .14); border-radius: 12px;
        outline: none; background: #202b3a; color: #f5f7f6; font: inherit; font-size: 15px;
        transition: border-color .16s ease, box-shadow .16s ease, background .16s ease;
      }
      input::placeholder { color: #88948c; }
      input:focus { border-color: #23a770; background: #202d32; box-shadow: 0 0 0 4px rgba(35, 167, 112, .15); }
      button {
        width: 100%; min-height: 48px; margin-top: 14px; border: 0; border-radius: 999px;
        background: #f7faf8; color: #08110c; font: inherit; font-size: 15px; font-weight: 600;
        cursor: pointer; transition: background .16s ease, transform .16s ease;
      }
      button:hover { background: #dff3e8; }
      button:active { transform: scale(.99); }
      button:focus-visible { outline: 3px solid #27bb7c; outline-offset: 4px; }
      .error { margin: 18px 0 0; color: #ffb4a8; font-size: 14px; line-height: 1.45; }
      @media (max-width: 560px) {
        body { padding: 20px 16px; }
        .layout { gap: 18px; }
        .card { padding: 28px 22px 24px; border-radius: 22px; }
        h1 { font-size: 24px; }
      }
      @media (prefers-reduced-motion: reduce) { *, *::before, *::after { transition-duration: .01ms !important; } }
    </style>
  </head>
  <body>
    <main class="layout">
      <div class="brand" aria-label="Seltra">
        <img src="${iconDataUrl}" alt="">
        <span>seltra</span>
      </div>
      <section class="card" aria-labelledby="sign-in-title">
        <h1 id="sign-in-title">Sign in to Seltra</h1>
        <p class="intro">Use the email and password provided for your Seltra workspace.</p>
        <form method="post" action="/api/auth/login">
          <div class="field">
            <label for="email">Email</label>
            <input id="email" name="email" type="email" autocomplete="username" placeholder="you@example.com" required autofocus>
          </div>
          <div class="field">
            <label for="password">Password</label>
            <input id="password" name="password" type="password" autocomplete="current-password" placeholder="Enter your password" required>
          </div>
          <button type="submit">Sign in</button>
          ${hasError ? '<p class="error" role="alert">Sign in failed. Check your credentials and try again.</p>' : ""}
        </form>
      </section>
    </main>
  </body>
</html>`;
}
