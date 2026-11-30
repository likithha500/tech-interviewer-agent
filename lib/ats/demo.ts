
import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  ATSProvider,
  ATSConfigStatus,
  ATSCandidateSearchResult,
  ATSSyncPayload,
  ATSSyncResult,
} from "./types";

export class DemoATSProvider implements ATSProvider {
  readonly providerType = "demo" as const;

  isConfigured(): ATSConfigStatus {
    return {
      configured: true,
      provider: this.providerType,
      message: "Demo Mode — No External ATS Connected",
      details: {
        mode: "simulated_local",
        storage: "supabase.demo_ats_records",
      },
    };
  }

  async searchCandidates(
    query: string
  ): Promise<ATSCandidateSearchResult[]> {
    const trimmed = query.trim().toLowerCase();
    const admin = createAdminClient();

    let dbQuery = admin
      .from("candidates")
      .select("id, name, email, application_id, college")
      .limit(10);

    if (trimmed.includes("@")) {
      dbQuery = dbQuery.ilike("email", `%${trimmed}%`);
    } else if (trimmed) {
      dbQuery = dbQuery.ilike("name", `%${trimmed}%`);
    }

    const { data: candidates, error } = await dbQuery;

    if (error || !candidates) {
      console.error("[Demo ATS] Candidate search failed:", error);
      return [];
    }

    return candidates.map((c) => ({
      externalCandidateId: `demo-cand-${c.id.slice(0, 8)}`,
      name: c.name || "Unknown Candidate",
      email: c.email || "",
      externalApplicationId: `demo-app-${c.id.slice(0, 8)}`,
      jobTitle: "Full Stack Engineer (Demo Role)",
      profileUrl: `/admin/demo-ats?candidateId=${c.id}`,
    }));
  }

  async pushScorecard(
    payload: ATSSyncPayload
  ): Promise<ATSSyncResult> {
    try {
      const admin = createAdminClient();

      console.log("[Demo ATS] Starting scorecard push:", {
        interviewId: payload.interviewId,
        candidateId: payload.candidateId,
      });

      if (!payload.interviewId || !payload.candidateId) {
        return {
          success: false,
          httpStatus: 400,
          errorMessage: "Missing interview or candidate ID.",
        };
      }

      if (
        payload.overallScore == null ||
        !Number.isFinite(payload.overallScore)
      ) {
        return {
          success: false,
          httpStatus: 400,
          errorMessage: "Invalid overall score.",
        };
      }

      if (
        !["Hire", "Hold", "Reject"].includes(
          payload.humanDecision
        )
      ) {
        return {
          success: false,
          httpStatus: 400,
          errorMessage: "Final human decision is required.",
        };
      }

      const evaluationFeedback =
        this.formatFeedbackSummary(payload);

      const { data, error } = await admin
        .from("demo_ats_records")
        .upsert(
          {
            interview_id: payload.interviewId,
            candidate_id: payload.candidateId,
            candidate_name: payload.candidateName,
            candidate_email: payload.candidateEmail || null,
            overall_score: payload.overallScore,
            skill_scores: payload.skills,
            strengths: payload.strengths,
            weaknesses: payload.weaknesses,
            ai_recommendation: payload.aiRecommendation,
            final_human_decision: payload.humanDecision,
            evaluation_feedback: evaluationFeedback,
            received_at: new Date().toISOString(),
          },
          {
            onConflict: "interview_id",
          }
        )
        .select("id")
        .single();

      if (error) {
        console.error("[Demo ATS] Database upsert failed:", {
          code: error.code,
          message: error.message,
          details: error.details,
          hint: error.hint,
        });

        return {
          success: false,
          httpStatus: 500,
          errorMessage:
            `Demo ATS storage failed: ${error.message}`,
        };
      }

      if (data?.id == null) {
        console.error("[Demo ATS] No record ID returned.");

        return {
          success: false,
          httpStatus: 500,
          errorMessage:
            "Demo ATS storage returned no record ID.",
        };
      }

      const demoRecordId = String(data.id);

      console.log("[Demo ATS] Scorecard saved successfully:", {
        recordId: demoRecordId,
        interviewId: payload.interviewId,
      });

      const externalUrl = this.getRecordUrl(
        payload.externalCandidateId,
        payload.externalApplicationId
      );

      return {
        success: true,
        httpStatus: 200,
        externalRecordReference: `demo_ats_${demoRecordId}`,
        externalUrl: externalUrl ?? undefined,
      };
    } catch (error) {
      console.error("[Demo ATS] Unexpected error:", error);

      return {
        success: false,
        httpStatus: 500,
        errorMessage: "Unexpected Demo ATS synchronization error. Check server logs.",
      };
    }
  }

  getRecordUrl(
    externalCandidateId: string,
    externalApplicationId?: string
  ): string | null {
    return "/admin/demo-ats";
  }

  private formatFeedbackSummary(
    p: ATSSyncPayload
  ): string {
    const skillList = p.skills
      .map(
        (s) =>
          `${s.skill}: ${s.score ?? "Not evaluated"}/${s.maxScore ?? "N/A"}${s.feedback ? ` (${s.feedback})` : ""
          }`
      )
      .join("; ");

    return (
      `Simulated Demo ATS Scorecard — ` +
      `Overall: ${p.overallScore}%. ` +
      `Skills: [${skillList}]. ` +
      `Strengths: [${p.strengths.join(", ")}]. ` +
      `Areas for Improvement: [${p.weaknesses.join(", ")}]. ` +
      `AI Recommendation: ${p.aiRecommendation}. ` +
      `Final Human Decision: ${p.humanDecision}.`
    );
  }
}
