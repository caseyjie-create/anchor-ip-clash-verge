use crate::core::notify::NoticeStatus;
use anyhow::Result;
use tauri::Url;
use tristr::alias::String;

use crate::{
    config::{build_remote_profile, profiles},
    core::{handle, timer::Timer},
    utils::help,
};
use clash_verge_logging::{Type, logging, logging_error};
use clash_verge_subscription::decode_subscription_link;

pub(super) async fn resolve_scheme(param: &str) -> Result<()> {
    let param_str = if param.starts_with("[") && param.len() > 4 {
        param
            .get(2..param.len() - 2)
            .ok_or_else(|| anyhow::anyhow!("Invalid string slice boundaries"))?
    } else {
        param
    };
    let masked_deep_link = help::mask_url(param_str);

    logging!(debug, Type::Config, "received deep link: {masked_deep_link}");

    let link_parsed = Url::parse(param_str)
        .map_err(|e| anyhow::anyhow!("failed to parse deep link: {e:?}, param: {masked_deep_link}"))?;

    let Some(link) = decode_subscription_link(&link_parsed) else {
        logging!(
            warn,
            Type::Config,
            "missing url parameter in deep link: {masked_deep_link}"
        );
        return Ok(());
    };

    let name = link.name.map(String::from);
    import_subscription(&link.url, name.as_ref()).await;
    Ok(())
}

async fn import_subscription(url: &str, name: Option<&String>) {
    let result = async {
        let item = build_remote_profile(url, name, None, None).await?;
        profiles::commit_new_profile(item).await
    }
    .await;
    if let Err(error) = result {
        logging!(error, Type::Config, "failed to import subscription: {error:#}");
        handle::Handle::notice(NoticeStatus::ImportSubUrlError, error.to_string());
        return;
    }

    logging_error!(Type::Timer, Timer::global().refresh().await);
    handle::Handle::notice(NoticeStatus::ImportSubUrlOk, "");
    handle::Handle::refresh_verge();
}
