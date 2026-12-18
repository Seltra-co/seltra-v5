/**
 * The email that carries a one-time code. The code is the whole point of the message, so it comes first: a slim
 * header, one heading, the code in a large tile that sits in the first screen of any inbox, then the safety notes.
 * Table layout and inline styles only, so it renders the same in Gmail, Outlook and Apple Mail.
 */

const LOGO_URL = 'https://res.cloudinary.com/dfmsaarli/image/upload/ICON_large_ngiv41.png'

function escapeHtml(value: unknown) {
  return String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!))
}

export type OtpEmailInput = {
  heading: string
  intro: string
  code: string
  minutes?: number
  /** Said under the code when the person did not ask for it. */
  ignoreNote: string
  preheader: string
}

export function otpEmailHtml(input: OtpEmailInput): string {
  const minutes = input.minutes ?? 10
  const font = "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif"
  const mono = "ui-monospace,SFMono-Regular,Menlo,Consolas,'Liberation Mono',monospace"
  return `<!DOCTYPE html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><meta name="supported-color-schemes" content="light"></head>
<body style="margin:0;padding:0;background:#f3f5f4;font-family:${font};-webkit-text-size-adjust:100%">
${input.preheader}
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f3f5f4;padding:32px 12px">
  <tr><td align="center">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:480px;background:#ffffff;border:1px solid #e3e8e5;border-radius:18px">
      <tr><td style="padding:26px 32px 0">
        <table role="presentation" cellpadding="0" cellspacing="0"><tr>
          <td style="background:#ecfdf3;border-radius:10px;width:34px;height:34px;text-align:center;vertical-align:middle"><img src="${LOGO_URL}" width="22" height="16" alt="" style="display:block;margin:auto" /></td>
          <td style="padding-left:9px;font-size:19px;font-weight:700;letter-spacing:-0.4px;color:#0b1f17;vertical-align:middle">seltra</td>
        </tr></table>
      </td></tr>
      <tr><td style="padding:22px 32px 0">
        <h1 style="margin:0;font-size:22px;line-height:1.25;font-weight:700;color:#0b1220;letter-spacing:-0.3px">${escapeHtml(input.heading)}</h1>
        <p style="margin:8px 0 0;font-size:15px;line-height:1.6;color:#4b5563">${escapeHtml(input.intro)}</p>
      </td></tr>
      <tr><td style="padding:20px 32px 0">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f0fbf4;border:1px solid #c7ecd5;border-radius:14px">
          <tr><td align="center" style="padding:18px 12px 0;font-size:14px;color:#374151">Your Seltra verification code is:</td></tr>
          <tr><td align="center" style="padding:8px 12px 8px">
            <div style="font-family:${mono};font-size:38px;line-height:1.1;font-weight:700;letter-spacing:0.3em;padding-left:0.3em;color:#0b1220">${escapeHtml(input.code)}</div>
          </td></tr>
          <tr><td align="center" style="padding:0 12px 18px;font-size:12.5px;color:#4d7c63">Works once &middot; expires in ${minutes} minutes</td></tr>
        </table>
      </td></tr>
      <tr><td style="padding:18px 32px 0">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#fafaf9;border-radius:12px">
          <tr>
            <td width="36" valign="top" style="padding:14px 0 14px 14px;font-size:16px;line-height:1">&#128274;</td>
            <td style="padding:13px 14px 13px 8px;font-size:13px;line-height:1.55;color:#4b5563"><strong style="color:#0b1220">Keep it to yourself.</strong> Seltra will never ask you for this code by phone, chat or email.</td>
          </tr>
        </table>
      </td></tr>
      <tr><td style="padding:16px 32px 0;font-size:13px;line-height:1.6;color:#6b7280">${escapeHtml(input.ignoreNote)}</td></tr>
      <tr><td style="padding:24px 32px 26px">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-top:1px solid #edf0ee">
          <tr><td style="padding-top:16px;font-size:11.5px;line-height:1.6;color:#9ca3af">
            <span style="display:inline-block;background:#ecfdf3;border:1px solid #c7ecd5;color:#166534;font-weight:600;font-size:11px;padding:3px 9px;border-radius:999px">&#10003;&nbsp;Secured by Seltra</span><br>
            <span style="display:block;padding-top:10px">Seltra Company Limited &middot; Accra, Ghana &middot; <a href="https://seltra.co" style="color:#16a34a;text-decoration:none">seltra.co</a></span>
          </td></tr>
        </table>
      </td></tr>
    </table>
  </td></tr>
</table>
</body>
</html>`
}
