use aes_gcm::{
    Aes256Gcm, Nonce,
    aead::{Aead as _, KeyInit as _},
};
use anyhow::{Context as _, Result, anyhow, bail};
use base64::{Engine as _, engine::general_purpose::STANDARD as BASE64};
use clash_verge_config_render::FixedIpConfig;
use serde::{Deserialize, Serialize};
use sha2::{Digest as _, Sha256};
use zeroize::Zeroizing;

const BACKUP_FORMAT: &str = "anchorip-backup-v1";
const KDF_NAME: &str = "sha256-iter-100k";
const KDF_ROUNDS: u32 = 100_000;

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct EncryptedEnvelope {
    format: String,
    kdf: String,
    salt: String,
    nonce: String,
    ciphertext: String,
}

fn derive_key(passphrase: &str, salt: &[u8; 16]) -> Zeroizing<[u8; 32]> {
    let mut state = [0u8; 32];
    let mut hasher = Sha256::new();
    hasher.update(salt);
    hasher.update(passphrase.as_bytes());
    state.copy_from_slice(&hasher.finalize());

    for round in 0..KDF_ROUNDS {
        let mut h = Sha256::new();
        h.update(state);
        h.update(salt);
        h.update(round.to_le_bytes());
        state.copy_from_slice(&h.finalize());
    }
    Zeroizing::new(state)
}

pub fn export_encrypted_bundle(config: &FixedIpConfig, passphrase: &str) -> Result<String> {
    encrypt(config, passphrase, BACKUP_FORMAT)
}

pub(super) fn encrypt(config: &impl Serialize, passphrase: &str, format: &str) -> Result<String> {
    if passphrase.chars().count() < 4 {
        bail!("加密口令长度至少为 4 个字符");
    }
    let plaintext = Zeroizing::new(serde_json::to_vec(config).context("failed to serialize backup")?);

    let mut salt = [0u8; 16];
    let mut nonce_bytes = [0u8; 12];
    getrandom::fill(&mut salt).map_err(|err| anyhow!("failed to generate salt: {err}"))?;
    getrandom::fill(&mut nonce_bytes).map_err(|err| anyhow!("failed to generate nonce: {err}"))?;

    let key = derive_key(passphrase, &salt);
    let cipher = Aes256Gcm::new((&*key).into());
    let nonce = Nonce::from(nonce_bytes);
    let ciphertext = cipher
        .encrypt(&nonce, plaintext.as_slice())
        .map_err(|err| anyhow!("failed to encrypt backup bundle: {err}"))?;

    let envelope = EncryptedEnvelope {
        format: format.to_owned(),
        kdf: KDF_NAME.to_owned(),
        salt: BASE64.encode(salt),
        nonce: BASE64.encode(nonce_bytes),
        ciphertext: BASE64.encode(ciphertext),
    };

    serde_json::to_string_pretty(&envelope).context("failed to encode backup envelope")
}

pub fn import_encrypted_bundle(bundle_json: &str, passphrase: &str) -> Result<FixedIpConfig> {
    let value: serde_json::Value = decrypt(bundle_json, passphrase, BACKUP_FORMAT)?;
    if !value["enabled"].is_boolean() || !value["vps"].is_object() || !value["residential"].is_object() {
        bail!("专线备份不完整，请选择正确的文件");
    }
    serde_json::from_value(value).context("备份中的专线配置无法识别")
}

pub(super) fn decrypt<T: serde::de::DeserializeOwned>(bundle_json: &str, passphrase: &str, format: &str) -> Result<T> {
    if passphrase.is_empty() {
        bail!("请输入解密口令");
    }
    let envelope: EncryptedEnvelope =
        serde_json::from_str(bundle_json.trim()).context("无效的 .anchorip 备份文件格式")?;
    if envelope.format != format || envelope.kdf != KDF_NAME {
        bail!("不支持的备份格式，请选择对应的配置文件");
    }

    let salt_vec = BASE64.decode(&envelope.salt).context("备份文件 salt 损坏")?;
    let nonce_vec = BASE64.decode(&envelope.nonce).context("备份文件 nonce 损坏")?;
    let ciphertext = BASE64.decode(&envelope.ciphertext).context("备份文件密文损坏")?;

    let salt: [u8; 16] = salt_vec.try_into().map_err(|_| anyhow!("备份文件 salt 长度无效"))?;
    let nonce_bytes: [u8; 12] = nonce_vec.try_into().map_err(|_| anyhow!("备份文件 nonce 长度无效"))?;

    let key = derive_key(passphrase, &salt);
    let cipher = Aes256Gcm::new((&*key).into());
    let nonce = Nonce::from(nonce_bytes);
    let plaintext = Zeroizing::new(
        cipher
            .decrypt(&nonce, ciphertext.as_slice())
            .map_err(|_| anyhow!("解密失败：口令错误或备份文件已被篡改"))?,
    );

    serde_json::from_slice(&plaintext).context("解密成功但配置结构无法解析")
}

#[cfg(test)]
#[allow(clippy::expect_used, reason = "tests assert by panicking")]
mod tests {
    use super::*;

    #[test]
    fn encrypted_bundle_roundtrips_and_rejects_wrong_passphrase() {
        let mut cfg = FixedIpConfig {
            enabled: true,
            process_names: vec!["Cursor.exe".to_owned()],
            ..Default::default()
        };
        cfg.vps.server = "198.23.214.88".to_owned();
        cfg.vps.password = Some("s3cr3t-vps".to_owned());
        cfg.residential.server = "104.222.58.14".to_owned();

        let bundle = export_encrypted_bundle(&cfg, "my-team-pass").expect("export should succeed");
        assert!(!bundle.contains("s3cr3t-vps"));
        assert!(!bundle.contains("198.23.214.88"));

        let decoded = import_encrypted_bundle(&bundle, "my-team-pass").expect("import should succeed");
        assert_eq!(decoded, cfg);

        assert!(import_encrypted_bundle(&bundle, "wrong-pass").is_err());
    }
}
