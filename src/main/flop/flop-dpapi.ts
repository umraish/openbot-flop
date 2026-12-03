import { spawn } from "node:child_process";
import { constants } from "node:fs";
import { access } from "node:fs/promises";
import { join } from "node:path";
import { sourceText } from "@openbot/i18n/source";
import { flopToolEnv } from "./flop-command";
import { publicFlopText, rememberFlopPassword } from "./flop-password";

const PASSWORD_XML = "pw.xml";
const PASSWORD_LIMIT = 4_096;

const SCRIPT = `
$ErrorActionPreference = 'Stop'
$loaded = Import-Clixml -Path $env:OPENBOT_FLOP_PW_XML
$secret = $null
if ($loaded -is [System.Security.SecureString]) { $secret = $loaded }
elseif ($null -ne $loaded.Password -and $loaded.Password -is [System.Security.SecureString]) { $secret = $loaded.Password }
if ($null -eq $secret) { throw 'The password file is not a Windows secure string.' }
$pointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secret)
try { [Runtime.InteropServices.Marshal]::PtrToStringBSTR($pointer) }
finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($pointer) }
`;

export function flopLegacyPasswordScript(): string {
  return SCRIPT;
}

async function exists(path: string): Promise<boolean> {
  try {
    await access(path, constants.R_OK);
    return true;
  } catch {
    return false;
  }
}

function runPowerShell(file: string): Promise<{ code: number | null; stdout: string; stderr: string }> {
  const encoded = Buffer.from(flopLegacyPasswordScript(), "utf16le").toString("base64");
  return new Promise((resolve) => {
    const child = spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-EncodedCommand", encoded], {
      env: { ...flopToolEnv(), OPENBOT_FLOP_PW_XML: file },
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => {
      if (stdout.length < PASSWORD_LIMIT) stdout += chunk;
    });
    child.stderr.on("data", (chunk: string) => {
      if (stderr.length < PASSWORD_LIMIT) stderr += chunk;
    });
    child.on("error", () => resolve({ code: 1, stdout: "", stderr: "" }));
    child.on("close", (code) => resolve({ code, stdout: stdout.replace(/\r?\n$/u, ""), stderr }));
  });
}

export async function readLegacyFlopPassword(directory: string, platform: NodeJS.Platform): Promise<string> {
  const file = join(directory, PASSWORD_XML);
  if (!(await exists(file))) throw new Error(sourceText("error.provider.flopPasswordMissing"));
  if (platform !== "win32") throw new Error(sourceText("error.provider.flopImportWindows"));
  const result = await runPowerShell(file);
  const password = result.stdout;
  if (result.code !== 0 || password.length === 0 || password.length >= PASSWORD_LIMIT) {
    throw new Error(sourceText("error.provider.flopImportFailed"));
  }
  rememberFlopPassword("legacy-import", password);
  return password;
}

export function legacyPasswordFailure(error: unknown): string {
  const message = error instanceof Error ? error.message : "";
  return publicFlopText(message, [], 300) || sourceText("error.provider.flopImportFailed");
}
