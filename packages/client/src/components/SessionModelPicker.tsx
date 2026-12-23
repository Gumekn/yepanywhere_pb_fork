import type { ModelInfo, ProviderName } from "@yep-anywhere/shared";
import { useSessionModelCatalog } from "../hooks/useSessionModelCatalog";
import { useI18n } from "../i18n";
import {
  type SessionModelSelection,
  buildSessionModelSelection,
  findSessionModel,
  formatSessionModelLabel,
  getSessionModelEffortOptions,
  requestModelId,
  resolveNextSessionModel,
  switchableSessionModels,
} from "../lib/sessionModelSelection";
import { Modal } from "./ui/Modal";

export interface SessionModelPickerProps {
  provider?: ProviderName;
  /** Model/effort the session last used (the default for the next send). */
  sessionModel?: string;
  sessionReasoningEffort?: string;
  /** Pending choice for the next send; null keeps the session's own. */
  selection: SessionModelSelection | null;
  onSelectionChange: (selection: SessionModelSelection | null) => void;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  disabled?: boolean;
}

/**
 * Composer chip showing the model and reasoning effort the next send will
 * use. Picking only records the choice; the send applies it.
 */
export function SessionModelPicker({
  provider,
  sessionModel,
  sessionReasoningEffort,
  selection,
  onSelectionChange,
  open,
  onOpenChange,
  disabled,
}: SessionModelPickerProps) {
  const { t } = useI18n();
  const { models: catalog, loading } = useSessionModelCatalog(provider, open);
  const models = switchableSessionModels(provider, catalog);
  const next = resolveNextSessionModel({
    provider,
    models: catalog,
    sessionModel,
    sessionReasoningEffort,
    selection,
  });
  const label = formatSessionModelLabel(next);
  if (!label && catalog.length === 0) return null;

  const pending = selection !== null;
  const currentModel = findSessionModel(provider, models, sessionModel);
  const choose = (picked: ModelInfo, pickedEffort?: string) => {
    onSelectionChange(
      buildSessionModelSelection({
        provider,
        picked,
        pickedEffort,
        models,
        sessionModel,
        sessionReasoningEffort,
      }),
    );
    onOpenChange(false);
  };
  const title = pending
    ? t("sessionModelPickerPendingTitle")
    : t("sessionModelPickerTitle");

  return (
    <>
      <button
        type="button"
        className={`session-model-picker-trigger${pending ? " pending" : ""}`}
        onClick={() => onOpenChange(true)}
        disabled={disabled}
        title={title}
        aria-label={`${title}: ${label ?? t("sessionModelPickerUnknown")}`}
      >
        {pending && (
          <span className="session-model-picker-dot" aria-hidden="true" />
        )}
        <span className="session-model-picker-label">
          {label ?? t("sessionModelPickerUnknown")}
        </span>
      </button>
      {open && (
        <Modal
          title={t("sessionModelPickerModalTitle")}
          onClose={() => onOpenChange(false)}
        >
          <div className="model-switch-content">
            <p className="session-model-picker-hint">
              {t("sessionModelPickerHint")}
            </p>
            {pending && (
              <button
                type="button"
                className="session-model-picker-reset"
                onClick={() => {
                  onSelectionChange(null);
                  onOpenChange(false);
                }}
              >
                {t("sessionModelPickerReset")}
              </button>
            )}
            {loading && (
              <div className="model-switch-loading">
                {t("modelSwitchLoading")}
              </div>
            )}
            {!loading && models.length === 0 && (
              <div className="model-switch-loading">
                {t("modelSwitchEmpty")}
              </div>
            )}
            {models.length > 0 && (
              <div className="model-switch-list">
                {models.map((model) => {
                  const isNext = next.info
                    ? next.info.id === model.id
                    : next.model === requestModelId(provider, model);
                  const isSessionModel = currentModel?.id === model.id;
                  const efforts = getSessionModelEffortOptions(provider, model);
                  return (
                    <div key={model.id} className="model-switch-entry">
                      <button
                        type="button"
                        className={`model-switch-item ${isNext ? "current" : ""}`}
                        onClick={() => choose(model)}
                      >
                        <span className="model-switch-name">{model.name}</span>
                        {model.description && (
                          <span className="model-switch-description">
                            {model.description}
                          </span>
                        )}
                        {isSessionModel && (
                          <span className="model-switch-badge">
                            {t("modelSwitchCurrent")}
                          </span>
                        )}
                      </button>
                      {efforts.length > 0 && (
                        <div className="model-switch-efforts">
                          {efforts.map(({ reasoningEffort }) => {
                            const isNextEffort =
                              isNext &&
                              next.reasoningEffort === reasoningEffort;
                            return (
                              <button
                                key={reasoningEffort}
                                type="button"
                                className={`model-switch-effort ${isNextEffort ? "current" : ""}`}
                                aria-pressed={isNextEffort}
                                onClick={() => choose(model, reasoningEffort)}
                              >
                                {reasoningEffort}
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </Modal>
      )}
    </>
  );
}
