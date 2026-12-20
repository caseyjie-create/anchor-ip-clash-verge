use crate::{
    config::{
        Config, PrfOption, fetch_subscription, prepare_remote_refresh, profiles::save_remote_refresh,
        subscription_proxy,
    },
    core::{
        CoreManager, handle,
        notify::{NoticeStatus, Refresh, announce},
        validate::ValidationOutcome,
    },
    utils::help::mask_err,
};
use anyhow::{Result, bail};
use clash_verge_logging::{Type, logging};
use tristr::alias::String;

async fn should_update_profile(uid: &str, ignore_auto_update: bool) -> Result<Option<(String, Option<PrfOption>)>> {
    let profiles = Config::profiles().await;
    let profiles = profiles.latest_arc();
    let item = profiles.get_item(uid)?;
    let is_remote = item.itype.as_ref().is_some_and(|s| s == "remote");

    if !is_remote {
        logging!(info, Type::Config, "[订阅更新] 不是远程订阅，跳过更新");
        Ok(None)
    } else if item.url.is_none() {
        logging!(warn, Type::Config, "[订阅更新] 缺少URL，无法更新");
        bail!("failed to get the profile item url");
    } else if !ignore_auto_update && !item.option.as_ref().and_then(|o| o.allow_auto_update).unwrap_or(true) {
        logging!(info, Type::Config, "[订阅更新] 禁止自动更新，跳过更新");
        Ok(None)
    } else {
        Ok(Some((
            item.url.clone().ok_or_else(|| anyhow::anyhow!("Profile URL is None"))?,
            item.option.clone(),
        )))
    }
}

#[tracing::instrument(skip_all, level = "info", fields(uid = %uid))]
async fn perform_profile_update(
    uid: &str,
    url: &str,
    profile_options: Option<&PrfOption>,
    overrides: Option<&PrfOption>,
    is_manual_trigger: bool,
) -> Result<()> {
    let options = PrfOption::merge(profile_options, overrides);
    let options = options.as_ref();
    let configured_proxy = subscription_proxy(options);
    let profiles = Config::profiles().await;
    let profiles_arc = profiles.latest_arc();
    let profile_name = profiles_arc
        .get_item(uid)
        .ok()
        .and_then(|item| item.name.clone())
        .unwrap_or_else(|| String::from("UnKnown Profile"));

    let direct_only =
        overrides.is_some_and(|option| option.with_proxy == Some(false) && option.self_proxy == Some(false));
    let last_err = match fetch_subscription(url, options, direct_only).await {
        Ok((route, downloaded)) => {
            // A persistence error must not replay a successful download with another transport.
            let profiles = Config::profiles().await;
            let snapshot = profiles.latest_arc();
            let current = snapshot.get_item(uid)?;
            anyhow::ensure!(
                current.itype.as_deref() == Some("remote") && current.url.as_deref() == Some(url),
                "profile source changed during refresh"
            );
            let refresh = prepare_remote_refresh(downloaded, current.option.as_ref()).await?;
            save_remote_refresh(uid, url, refresh).await?;
            if route != configured_proxy && route != crate::utils::network::ProxyType::None {
                handle::Handle::notice(NoticeStatus::UpdateWithClashProxy, profile_name.as_str());
            }
            return Ok(());
        }
        Err(error) => error,
    };

    let last_err = mask_err(&last_err.to_string());
    if is_manual_trigger {
        handle::Handle::notice(
            NoticeStatus::UpdateFailedEvenWithClash,
            format!("{profile_name} - {last_err}"),
        );
    }
    bail!(last_err)
}

#[tracing::instrument(skip_all, level = "info", fields(uid = %uid, manual = is_manual_trigger))]
pub async fn update_profile(uid: &str, option: Option<&PrfOption>, is_manual_trigger: bool) -> Result<()> {
    let subscription = should_update_profile(uid, is_manual_trigger).await?;

    if let Some((url, profile_options)) = subscription {
        return perform_profile_update(uid, &url, profile_options.as_ref(), option, is_manual_trigger).await;
    }
    let profiles = Config::profiles().await;
    let is_current = profiles.latest_arc().current.as_deref() == Some(uid);
    let should_refresh = is_current || is_manual_trigger;

    if should_refresh {
        logging!(debug, Type::Config, "[订阅更新] 更新内核配置");
        match CoreManager::global().update_config_with_force(is_manual_trigger).await {
            Ok(outcome) if outcome.is_valid() => announce(Refresh::Clash),
            Ok(outcome @ (ValidationOutcome::Skipped { .. } | ValidationOutcome::Busy)) if !is_manual_trigger => {
                logging!(info, Type::Config, "[订阅更新] 本次配置刷新已跳过: {}", outcome);
            }
            result => {
                let message = match result {
                    Ok(outcome) => outcome.to_string(),
                    Err(err) => err.to_string(),
                };
                let message = mask_err(&message);
                logging!(error, Type::Config, "[订阅更新] 更新失败: {}", message);
                handle::Handle::notice(NoticeStatus::UpdateFailed, message.as_str());
                bail!(message);
            }
        }
    }

    Ok(())
}
