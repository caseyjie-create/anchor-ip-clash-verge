# AnchorIP CLI (`anchor`)

Zero-dependency project-level fixed residential IP runner & diagnostic CLI for **AnchorIP V2.3+**.

## Features

- **Project-scoped network environments** (`.anchor-ip.yaml`, inspired by `direnv`): pin each repo to a specific AnchorIP fixed IP line without storing any proxy credentials in the repository.
- **Pre-flight exit verification (`--verify`)**: verifies the live public exit IP and enforces Exact IP Lock pauses before launching `claude`, `codex`, `npm`, or any CLI tool.
- **Instant route explanation**: inspect which Mihomo rule and fixed IP line a domain/process hits.

## Example `.anchor-ip.yaml`

```yaml
line: us-dev
verify_exit: true
strict_mode: true
exact_ip: true
```

## Usage

```bash
anchor status
anchor lines
anchor explain chatgpt.com --process chrome.exe
anchor check us-dev --exact-ip
anchor run -- claude
anchor run --line jp-work --verify --exact-ip -- npm install
anchor run --line us-dev --no-strict -- npm run dev
```

## Security

`anchor` authenticates automatically against AnchorIP's loopback-only (`127.0.0.1`) instance token stored in your OS user data directory (`singleton-instance.json`). No upstream proxy passwords are ever read or stored in project files.
