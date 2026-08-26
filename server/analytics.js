import { estimateAiCost, estimateTotalCost, transcriptCostEstimate } from "./cost.js";
import { getSupabaseAdmin } from "./db.js";

export async function recordAiUsageEvent({
  userId,
  requestType,
  model,
  usage,
  transcriptSource,
  transcriptRequested,
  transcriptSuccess,
  videoId,
  success = true
}) {
  const estimatedAiCost = estimateAiCost(usage);
  const transcriptCost = transcriptCostEstimate();

  const event = {
    user_id: userId,
    request_type: requestType,
    model: model || null,
    input_tokens: integerOrNull(usage?.prompt_tokens),
    output_tokens: integerOrNull(usage?.completion_tokens),
    total_tokens: integerOrNull(usage?.total_tokens),
    transcript_source: transcriptSource || null,
    transcript_requested: Boolean(transcriptRequested),
    transcript_success: transcriptSuccess == null ? null : Boolean(transcriptSuccess),
    video_id: videoId || null,
    success: Boolean(success),
    estimated_ai_cost: estimatedAiCost,
    transcript_cost: transcriptCost,
    estimated_total_cost: estimateTotalCost({ estimatedAiCost, transcriptCost })
  };

  const { error } = await getSupabaseAdmin().from("ai_usage_events").insert(event);
  if (error) {
    console.log("AI usage analytics insert failed:", error.message);
  }
}

function integerOrNull(value) {
  const number = Number(value);
  return Number.isInteger(number) ? number : null;
}
