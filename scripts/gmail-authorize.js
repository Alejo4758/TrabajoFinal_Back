// Autoriza una única vez a la API a mandar correos con la cuenta de Gmail y genera el GMAIL_REFRESH_TOKEN.
//
// Uso: node scripts/gmail-authorize.js <credencial.json> <archivo de salida>
//   <credencial.json>: el JSON del cliente OAuth "App de escritorio" descargado de Google Cloud Console
//   <archivo de salida>: donde se guardan GMAIL_CLIENT_ID, GMAIL_CLIENT_SECRET y GMAIL_REFRESH_TOKEN (formato .env)
//
// Abre el navegador para iniciar sesión con la cuenta que manda los correos. Los valores no se muestran en la consola.
// Solo pide permiso para ENVIAR (gmail.send): no puede leer ni borrar correos.
import fs from "node:fs";
import http from "node:http";
import crypto from "node:crypto";
import { exec } from "node:child_process";

const [credentialsPath, outputPath] = process.argv.slice(2);
if (!credentialsPath || !outputPath) {
  console.error("Uso: node scripts/gmail-authorize.js <credencial.json> <archivo de salida>");
  process.exit(1);
}

const json = JSON.parse(fs.readFileSync(credentialsPath, "utf8"));
const { client_id: clientId, client_secret: clientSecret } = json.installed || json.web || {};
if (!clientId || !clientSecret) {
  console.error('El JSON no tiene client_id/client_secret. ¿Es el de un cliente "App de escritorio"?');
  process.exit(1);
}

const SCOPE = "https://www.googleapis.com/auth/gmail.send";
const state = crypto.randomBytes(16).toString("hex");
const verifier = crypto.randomBytes(32).toString("base64url");
const challenge = crypto.createHash("sha256").update(verifier).digest("base64url");

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://127.0.0.1");
  if (url.pathname !== "/callback") return res.writeHead(404).end();

  const finish = (status, message) => {
    res.writeHead(status, { "Content-Type": "text/html; charset=utf-8" });
    res.end(`<p style="font-family:sans-serif;font-size:18px">${message}</p>`);
    server.close();
  };

  if (url.searchParams.get("state") !== state) return finish(400, "Estado inválido. Volvé a correr el script.");
  if (url.searchParams.get("error")) {
    console.error("Autorización cancelada:", url.searchParams.get("error"));
    process.exitCode = 1;
    return finish(400, "Autorización cancelada. Podés cerrar esta pestaña.");
  }

  const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code: url.searchParams.get("code"),
      client_id: clientId,
      client_secret: clientSecret,
      redirect_uri: redirectUri,
      grant_type: "authorization_code",
      code_verifier: verifier,
    }),
  });
  const tokens = await tokenRes.json();
  if (!tokenRes.ok || !tokens.refresh_token) {
    console.error("Google no devolvió un refresh token:", tokens.error || tokenRes.status, tokens.error_description || "");
    process.exitCode = 1;
    return finish(500, "No se pudo completar la autorización. Mirá la consola.");
  }

  fs.writeFileSync(
    outputPath,
    `GMAIL_CLIENT_ID=${clientId}\nGMAIL_CLIENT_SECRET=${clientSecret}\nGMAIL_REFRESH_TOKEN=${tokens.refresh_token}\n`,
    { mode: 0o600 },
  );
  console.log(`Listo: credenciales guardadas en ${outputPath} (permiso: ${tokens.scope})`);
  finish(200, "¡Listo! RedAT ya puede mandar correos. Podés cerrar esta pestaña.");
});

let redirectUri;
server.listen(0, "127.0.0.1", () => {
  redirectUri = `http://127.0.0.1:${server.address().port}/callback`;
  const authUrl =
    "https://accounts.google.com/o/oauth2/v2/auth?" +
    new URLSearchParams({
      client_id: clientId,
      redirect_uri: redirectUri,
      response_type: "code",
      scope: SCOPE,
      access_type: "offline",
      prompt: "consent", // fuerza a Google a devolver un refresh token aunque ya se haya autorizado antes
      state,
      code_challenge: challenge,
      code_challenge_method: "S256",
    });
  console.log("Abrí este enlace e iniciá sesión con la cuenta que manda los correos:\n" + authUrl);
  const opener = process.platform === "win32" ? `start "" "${authUrl}"` : process.platform === "darwin" ? `open "${authUrl}"` : `xdg-open "${authUrl}"`;
  exec(opener);
});
