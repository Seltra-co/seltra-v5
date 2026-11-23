import { getSubscriptionAccount } from "../services/codex_subscription_account";
import { createTypedHandler } from "./base";
import {
  settingsContracts,
  type WebAdvancedSettingsPatch,
} from "../types/settings";
import { writeSettings, readEffectiveSettings } from "../../main/settings";
import { validateProviderApiKey } from "../services/provider_api_key_validation_service";
import {
  connectCodexSubscription,
  disconnectCodexSubscription,
  acknowledgeSubscriptionConnection,
} from "../services/codex_subscription_auth";

export function registerSettingsHandlers() {
  const readWebAdvancedSettings = async () => {
    const settings = await readEffectiveSettings();
    return {
      enableSandboxScriptExecution:
        settings.enableSandboxScriptExecution === true,
      blockUnsafeNpmPackages: settings.blockUnsafeNpmPackages === true,
      autoApproveNonSchemaSql: settings.autoApproveNonSchemaSql === true,
    };
  };

  createTypedHandler(
    settingsContracts.acknowledgeSubscriptionConnection,
    async () => acknowledgeSubscriptionConnection(),
  );
  createTypedHandler(settingsContracts.getCodexSubscriptionStatus, async () =>
    getSubscriptionAccount(),
  );
  createTypedHandler(
    settingsContracts.connectCodexSubscription,
    async (_, options) =>
      connectCodexSubscription({ selectModel: options.selectModel }),
  );
  createTypedHandler(settingsContracts.disconnectCodexSubscription, async () =>
    disconnectCodexSubscription(),
  );
  // Note: Settings handlers intentionally use createTypedHandler without logging
  // to avoid logging sensitive data (API keys, tokens, etc.) from args/return values.

  createTypedHandler(settingsContracts.getUserSettings, async () => {
    return readEffectiveSettings();
  });

  createTypedHandler(settingsContracts.setUserSettings, async (_, settings) => {
    writeSettings(settings);
    return readEffectiveSettings();
  });

  createTypedHandler(
    settingsContracts.getWebAdvancedSettings,
    async () => readWebAdvancedSettings(),
  );

  createTypedHandler(
    settingsContracts.setWebAdvancedSettings,
    async (_, settings: WebAdvancedSettingsPatch) => {
      writeSettings(settings);
      return readWebAdvancedSettings();
    },
  );

  createTypedHandler(
    settingsContracts.validateProviderApiKey,
    async (_, params) => {
      return validateProviderApiKey(params);
    },
  );
}
