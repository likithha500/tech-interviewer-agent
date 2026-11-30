
"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { ATSService } from "@/lib/ats/service";

import {
  ATSProviderType,
  ATSConfigStatus,
  ATSCandidateSearchResult,
  ATSSyncResult,
} from "@/lib/ats/types";

async function requireAdmin() {
  const supabase = await createClient();

  const {
    data: { user },
    error,
  } = await supabase.auth.getUser();

  if (
    error ||
    !user ||
    user.app_metadata?.role !== "admin"
  ) {
    redirect("/login");
  }

  return user;
}

function isValidProvider(
  provider: ATSProviderType
): boolean {
  return ["demo", "greenhouse", "lever"].includes(
    provider
  );
}

function refreshReportPages() {
  revalidatePath("/reports");
  revalidatePath("/reports/[interviewId]", "page");
}

export async function getATSStatus(): Promise<
  Record<ATSProviderType, ATSConfigStatus>
> {
  await requireAdmin();

  return ATSService.getStatus();
}

export async function searchATSCandidates(
  provider: ATSProviderType,
  query: string
): Promise<{
  success: boolean;
  results?: ATSCandidateSearchResult[];
  error?: string;
}> {
  await requireAdmin();

  if (!isValidProvider(provider)) {
    return {
      success: false,
      error: "Invalid ATS provider.",
    };
  }

  try {
    const results =
      await ATSService.searchExternalCandidates(
        provider,
        query
      );

    return {
      success: true,
      results,
    };
  } catch (error) {
    console.error("[ATS Action] Search failed:", error);

    return {
      success: false,
      error: "Failed to search ATS candidates.",
    };
  }
}

export async function linkCandidateToATS(
  candidateId: string,
  provider: ATSProviderType,
  externalCandidateId: string,
  externalApplicationId?: string
): Promise<{
  success: boolean;
  error?: string;
}> {
  await requireAdmin();

  if (!isValidProvider(provider)) {
    return {
      success: false,
      error: "Invalid ATS provider.",
    };
  }

  if (!candidateId || !externalCandidateId?.trim()) {
    return {
      success: false,
      error: "Candidate and external IDs are required.",
    };
  }

  try {
    const result = await ATSService.linkCandidate(
      candidateId,
      provider,
      externalCandidateId,
      externalApplicationId
    );

    if (result.success) {
      refreshReportPages();
    }

    return result;
  } catch (error) {
    console.error("[ATS Action] Linking failed:", error);

    return {
      success: false,
      error: "Failed to link candidate. Check server logs.",
    };
  }
}

export async function unlinkCandidateFromATS(
  candidateId: string,
  provider: ATSProviderType
): Promise<{
  success: boolean;
  error?: string;
}> {
  await requireAdmin();

  if (!isValidProvider(provider)) {
    return {
      success: false,
      error: "Invalid ATS provider.",
    };
  }

  try {
    const result = await ATSService.unlinkCandidate(
      candidateId,
      provider
    );

    if (result.success) {
      refreshReportPages();
    }

    return result;
  } catch (error) {
    console.error("[ATS Action] Unlink failed:", error);

    return {
      success: false,
      error: "Failed to unlink candidate. Check server logs.",
    };
  }
}

export async function pushReportToATS(
  interviewId: string,
  provider: ATSProviderType
): Promise<ATSSyncResult> {
  await requireAdmin();

  if (!interviewId) {
    return {
      success: false,
      httpStatus: 400,
      errorMessage: "Interview ID is required.",
    };
  }

  if (!isValidProvider(provider)) {
    return {
      success: false,
      httpStatus: 400,
      errorMessage: "Invalid ATS provider.",
    };
  }

  console.log("[ATS Action] Push request received:", {
    interviewId,
    provider,
  });

  let result: ATSSyncResult;

  try {
    const config =
      ATSService.getProvider(provider).isConfigured();

    if (!config.configured) {
      return {
        success: false,
        httpStatus: 400,
        errorMessage:
          config.message || "ATS provider is not configured.",
      };
    }

    result = await ATSService.syncInterviewReport(
      interviewId,
      provider
    );

    if (result.success) {
      console.log("[ATS Action] Synchronization successful:", {
        interviewId,
        provider,
        reference: result.externalRecordReference,
      });
    } else {
      console.error("[ATS Action] Synchronization failed:", {
        interviewId,
        provider,
        error: result.errorMessage,
      });
    }
  } catch (error) {
    console.error(
      "[ATS Action] Unexpected synchronization error:",
      error
    );

    result = {
      success: false,
      httpStatus: 500,
      errorMessage:
        "ATS synchronization encountered an unexpected error. Check server logs.",
    };
  }

  try {
    refreshReportPages();

    revalidatePath(`/reports/${interviewId}`);
    revalidatePath("/demo-ats");
    revalidatePath("/admin/demo-ats");
  } catch (error) {
    console.error("[ATS Action] Page refresh failed:", error);
  }

  return result;
}
