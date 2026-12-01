"use server";
import { createHash } from "node:crypto";
import { createAdminClient } from "@/lib/supabase/admin";
import { executeCode, type CodingLanguage, type TestCase } from "@/lib/code-runner";
type RoundCategory = "DSA" | "Core CS" | "Coding";
const languages: CodingLanguage[] = ["python", "java", "cpp", "javascript"];
function hashToken(token: string) { return createHash("sha256").update(token).digest("hex"); }
function valid(token: string, questionId: string) {
    return typeof token === "string" && /^[a-f0-9]{64}$/i.test(token) && typeof questionId === "string" && /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(questionId);
}
function fail(error: string) { return { success: false as const, error, completed: false }; }
type RpcResult = { success?: boolean; error?: string; message?: string; completed?: boolean };
export async function submitRoundAnswer(token: string, category: RoundCategory, questionId: string, answer: string) {
    if (!valid(token, questionId) || (category !== "DSA" && category !== "Core CS") || typeof answer !== "string" || !answer.trim() || answer.length > 20000) return fail("Invalid written answer.");
    try {
        const admin = createAdminClient();
        const { data, error } = await admin.rpc("submit_candidate_round_answer", { p_token_hash: hashToken(token), p_category: category, p_question_id: questionId, p_answer: answer.trim() });
        const result = data as RpcResult | null;
        if (error || !result?.success) return fail(error ? "Unable to submit answer." : result?.error ?? "Answer submission failed.");
        return { success: true as const, message: result.message ?? "Answer submitted successfully.", completed: result.completed ?? false };
    } catch { return fail("Unable to submit answer. Please retry."); }
}
export async function submitCodingAnswer(token: string, questionId: string, language: CodingLanguage, sourceCode: string) {
    if (!valid(token, questionId) || !languages.includes(language) || typeof sourceCode !== "string" || !sourceCode.trim() || sourceCode.length > 18000) return fail("Invalid code or language.");
    try {
        const admin = createAdminClient();
        const tokenHash = hashToken(token);
        const { data: current, error: currentError } = await admin.rpc("get_candidate_round_question", { p_token_hash: tokenHash, p_category: "Coding" });
        if (currentError || (current as { question_id?: string } | null)?.question_id !== questionId) return fail("Invalid interview session or question.");
        const { data: question, error: questionError } = await admin.from("questions").select("id,category,test_cases").eq("id", questionId).eq("category", "Coding").eq("is_active", true).maybeSingle();
        if (questionError || !question) return fail("Unable to load coding question.");
        const testCases = question.test_cases as TestCase[] | null;
        if (!Array.isArray(testCases) || !testCases.length || testCases.length > 10 || testCases.some(t => !t || typeof t !== "object" || !("input" in t) || !("expected_output" in t))) return fail("Invalid test case configuration.");
        const { data: reserved, error: reserveError } = await admin.rpc("reserve_coding_execution", { p_token_hash: tokenHash, p_question_id: questionId });
        if (reserveError || reserved !== true) return fail("Execution unavailable or rate limited. Please wait 90 seconds before retrying.");
        const execution = await executeCode(language, sourceCode, testCases);
        if (!execution.success) return fail("Execution service unavailable. Please retry later.");
        const { data, error } = await admin.rpc("save_coding_answer", { p_token_hash: tokenHash, p_question_id: questionId, p_language: language, p_source_code: sourceCode, p_execution_result: { results: execution.results.map(r => ({ passed: r.passed, actualOutput: r.actualOutput, error: r.error ?? null })) }, p_passed: execution.passed, p_total: execution.total });
        const result = data as RpcResult | null;
        if (error || !result?.success) { console.error("Coding save failed", error?.code); return fail("Unable to save coding answer. Please refresh before retrying."); }
        return { success: true as const, message: "Code executed and submitted successfully.", completed: result.completed ?? false, passed: execution.passed, total: execution.total, testResults: execution.results.map(r => ({ passed: r.passed })) };
    } catch { return fail("Unable to complete coding submission. Please retry later."); }
}
