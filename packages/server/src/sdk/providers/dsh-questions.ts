/**
 * Translate DeepSeek Harness (`dsh`) `user-questions/request` items
 * (including `plan-review` from `exit_plan_mode`) into Yep's provider-neutral
 * `AskUserQuestion` / `ExitPlanMode` approval prompts, and convert answers
 * back into `AskUserQuestionAnswer`.
 */

export interface DshQuestionOption {
  label: string;
  description?: string;
}

export interface DshQuestionIntentPlanReview {
  kind: "plan-review";
  approve: string;
  callId?: string;
}

export interface DshQuestionIntentApproval {
  kind: "approval";
  approve: string;
  reject: string;
  remember?: { approve: string; reject: string };
}

export type DshQuestionIntent =
  | DshQuestionIntentPlanReview
  | DshQuestionIntentApproval;

export interface DshQuestionItem {
  id: string;
  question: string;
  detail?: string;
  header?: string;
  options?: DshQuestionOption[];
  multiSelect?: boolean;
  intent?: DshQuestionIntent;
}

export interface DshQuestionAnswerItem {
  id: string;
  selected: string[];
  custom?: string;
}

export interface DshQuestionAnswerBatch {
  answers: DshQuestionAnswerItem[];
}

export interface YepQuestionOption {
  label: string;
  value: string;
  description: string;
}

export interface YepQuestion {
  id: string;
  question: string;
  header: string;
  options: YepQuestionOption[];
  multiSelect: boolean;
  custom: boolean;
  required: boolean;
}

export function findPlanReviewQuestion(
  items: readonly DshQuestionItem[],
): DshQuestionItem | undefined {
  if (items.length !== 1) return undefined;
  const first = items[0];
  return first?.intent?.kind === "plan-review" ? first : undefined;
}

export function buildPlanReviewApprovalAnswer(
  item: DshQuestionItem,
  approved: boolean,
  feedback?: string,
): DshQuestionAnswerBatch | { cancelled: true } {
  const intent = item.intent?.kind === "plan-review" ? item.intent : undefined;
  const approveLabel = intent?.approve ?? "Approve";
  if (approved) {
    return {
      answers: [
        {
          id: item.id,
          selected: [approveLabel],
        },
      ],
    };
  }
  const trimmedFeedback = feedback?.trim();
  const declineOption = item.options?.find((opt) => opt.label !== approveLabel);
  if (declineOption || trimmedFeedback) {
    return {
      answers: [
        {
          id: item.id,
          selected: declineOption ? [declineOption.label] : [],
          ...(trimmedFeedback ? { custom: trimmedFeedback } : {}),
        },
      ],
    };
  }
  return { cancelled: true };
}

export function toYepQuestions(
  items: readonly DshQuestionItem[],
): YepQuestion[] {
  return items.map((item) => {
    const options: YepQuestionOption[] = Array.isArray(item.options)
      ? item.options.map((opt) => ({
          label: opt.label,
          value: opt.label,
          description: opt.description ?? "",
        }))
      : [];
    const questionText = item.detail?.trim()
      ? `${item.question}\n\n${item.detail.trim()}`
      : item.question;
    return {
      id: item.id,
      question: questionText,
      header: item.header?.trim() || "Question",
      options,
      multiSelect: item.multiSelect === true,
      custom: item.intent?.kind !== "approval",
      required: true,
    };
  });
}

export function buildDshQuestionAnswers(
  items: readonly DshQuestionItem[],
  rawAnswers: Record<string, unknown>,
): DshQuestionAnswerBatch {
  const answers: DshQuestionAnswerItem[] = items.map((item) => {
    const raw = rawAnswers[item.id] ?? rawAnswers[item.question];
    const optionLabels = new Set((item.options ?? []).map((opt) => opt.label));

    const values = (Array.isArray(raw) ? raw : raw !== undefined ? [raw] : [])
      .filter((v): v is string => typeof v === "string" && v.trim().length > 0)
      .map((v) => v.trim());

    const selected: string[] = [];
    const customParts: string[] = [];
    for (const value of values) {
      if (optionLabels.has(value)) {
        selected.push(value);
      } else {
        customParts.push(value);
      }
    }

    const custom = customParts.length > 0 ? customParts.join("\n") : undefined;
    return {
      id: item.id,
      selected,
      ...(custom !== undefined ? { custom } : {}),
    };
  });
  return { answers };
}
