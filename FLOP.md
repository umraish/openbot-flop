# Flop wallets in this OpenBot fork

Each OpenBot agent can have its own Flop testnet wallet. The wallet file and the password stay on this computer. OpenBot does not show the password, does not write it in the log, and does not put it in the agent prompt.

The wallet is opt-in for chat. Gemini, Antigravity, OpenCode, and the other providers stay available. Turn on **Use Flop for this agent** in the agent settings when you want that agent to call its local Flop endpoint.

Flop counts every wallet of one person as one participant.

## What you need on Windows 11

- [Bun](https://bun.sh) 1.4.2
- [Node.js](https://nodejs.org) 24, with `npm` on `PATH`. The app runs the Flop CLI with this Node. A packaged OpenBot still needs Node 24 on `PATH`.
- Git
- A network connection the first time an agent sets up a wallet. The app installs `@flop-labs/cli` 0.10.8 into the OpenBot user-data folder.

Check the tools:

```powershell
bun --version
node --version
npm --version
```

`bun --version` must print `1.4.2`. `node --version` must print `v24` or a later 24.x version.

## Run the app from source

In PowerShell, from this repository:

```powershell
bun install --frozen-lockfile
bun run dev
```

`bun install --frozen-lockfile` installs the repository dependencies. It does not install the Flop CLI. OpenBot installs that CLI on first wallet setup.

Open an agent, then open its settings. The **Flop wallet** section is at the bottom. On first launch, OpenBot creates a wallet for each existing agent and starts that agent's endpoint. If setup fails, choose **Set up Flop wallet**.

The endpoint listens on `127.0.0.1` only. Each agent has its own port. The port is in the range 32110–32999.

## Wallet files

OpenBot stores each agent under the profile's user-data folder.

- The installed app uses `%APPDATA%\OpenBot\flop\`.
- `bun run dev` uses `%APPDATA%\OpenBot Dev <instance>\flop\`. The dev command prints the instance id. It is often the renderer port.

Inside that `flop` folder:

- `agents\<agent-id>\wallet.json` is the encrypted Polkadot keystore. The key type is `sr25519`.
- `agents\<agent-id>\password.bin` is the keystore password, sealed with Electron `safeStorage` (Windows DPAPI).
- `registry.json` stores the public address, the port, and the faucet claim number. It does not store the password.

The password is passed to the Flop process only through the environment variable `OPENBOT_FLOP_KEY_PASSWORD`. It is not a command-line argument.

## Use the wallet

In the Flop section you can:

- Copy the SS58 address.
- Read the testnet balance. This calls `flop balance --network testnet`. It does not spend funds.
- Start or stop the local endpoint.
- Claim the testnet faucet. OpenBot keeps the claim `--nonce`. A retry of the same claim cannot pay twice. If the faucet says it consumed the nonce and paid nothing (`faucet_busy`), the next claim uses the next nonce.
- Turn on **Use Flop for this agent**. This adds a custom OpenAI-compatible provider that points at `http://127.0.0.1:<port>/v1` and selects it for that agent only. Turn it off to return to the previous provider.

The faucet is often busy (HTTP 503) or at its daily cap (HTTP 429). The panel shows that in plain words. Wait, then claim again. Do not claim in a loop.

A paid reply can still fail with HTTP 500 and the text `Supply a registered HTLC appraisal profile, version, model hash and measurement hash`. CLI 0.10.8 does not list a fix for that error. OpenBot shows the error and does not close.

## Import the two existing wallets

Do this before the first launch of this build if you can. If OpenBot already created a new wallet for an agent, import refuses to replace a different address.

The existing wallets are:

- `C:\Users\DELL\.flop\agents\google-propilot\wallet.json` and `pw.xml`
- `C:\Users\DELL\.flop\agents\learning-coach\wallet.json` and `pw.xml`

`pw.xml` is a Windows DPAPI password (`Export-Clixml` of a secure string or a credential). Only the same Windows user can read it. OpenBot reads it with PowerShell, seals it with `safeStorage`, and does not print it.

Name the OpenBot agents so the folder names match:

- An agent named `Google Propilot` matches `google-propilot`.
- An agent named `Learning Coach` matches `learning-coach`.

On first setup, OpenBot copies `wallet.json` into that agent's folder and seals the password from `pw.xml`. It does not run `flop keys generate`. The original folder stays in place. After the panel shows the same SS58 address, you can keep the original folder as a backup.

You can also import by hand:

1. Open the agent settings.
2. Choose **Import wallet**.
3. Select the folder that contains `wallet.json` and `pw.xml`.

Import does not replace an agent that already has a different address. Compare the addresses first.

## Build a Windows installer

The repository builds an NSIS installer and an unpacked folder. It does not build a single portable `.exe`.

Installer (NSIS, 64-bit):

```powershell
bun run dist:win
```

The installer is `dist\OpenBot-<version>-x64.exe`.

Unpacked app (copy the folder and run `OpenBot.exe`):

```powershell
bun run package:win
```

The program is `dist\win-unpacked\OpenBot.exe`.

Both commands need the Windows build tools that `electron-builder` uses, and they download voice and remote-desktop runtimes. A packaged app still needs Node.js 24 and `npm` on `PATH` so OpenBot can run the Flop CLI.

This feature runs on the computer that runs the agents. A joined server, the browser client, and the phone do not show the Flop panel. The wallet key cannot leave this computer.
