/**
 * Passerelle IA — fournisseur unique : DeepSeek.
 *
 * La clé vient exclusivement de DEEPSEEK_API_KEY (functions/.env ou secret
 * Firebase). Aucune clé n'est stockée en base ni exposée au navigateur.
 *
 * Stratégie :
 *  1. Budget de tokens large (contexte DeepSeek) avec marge de sécurité.
 *  2. Rotation entre deepseek-chat et deepseek-reasoner en cas d'échec.
 *  3. Blocage temporaire du modèle en cas de 429/503 (retry-after).
 *  4. Aucun fallback vers un autre fournisseur.
 */

export interface AiMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export interface AiProviderConfig {
  id: string;
  label: string;
  baseUrl: string;
  defaultModel: string;
  models: string[];
  envKeys: string[];
  freeTier: string;
  docsUrl: string;
}

export const AI_PROVIDERS: AiProviderConfig[] = [
  {
    id: "deepseek",
    label: "DeepSeek",
    baseUrl: "https://api.deepseek.com/v1/chat/completions",
    defaultModel: "deepseek-chat",
    // deepseek-chat : rapide et structuré. deepseek-reasoner : raisonnement
    // approfondi, plus lent — utilisé en secours si le chat échoue.
    models: ["deepseek-chat", "deepseek-reasoner"],
    envKeys: ["DEEPSEEK_API_KEY"],
    freeTier: "Selon le solde du compte DeepSeek",
    docsUrl: "https://api-docs.deepseek.com/",
  },
];

export interface AiAttempt {
  provider: string;
  model: string;
  status: number | null;
  error?: string;
}

export interface AiResult {
  text: string;
  provider: string;
  model: string;
  attempts: AiAttempt[];
}

/** Budget par défaut (marge de sécurité) pour le découpage de l'historique. */
const TPM_BUDGET = 7600;
/** Réponse minimale qu'on accepte de demander. */
const MIN_COMPLETION = 700;
/** Réponse maximale (un bilan complet tient largement). */
const MAX_COMPLETION = 3000;
/** Attente maximale quand tous les modèles sont saturés. */
const MAX_WAIT_MS = 25_000;
const REQUEST_TIMEOUT_MS = 45_000;

/** model -> timestamp de fin de blocage */
const cooldowns = new Map<string, number>();

function cooldownLeft(model: string): number {
  const until = cooldowns.get(model) ?? 0;
  const left = until - Date.now();
  if (left <= 0) {
    cooldowns.delete(model);
    return 0;
  }
  return left;
}

/** Parse "7.66s", "2m59.56s", "120ms" ou un nombre de secondes. */
function parseDuration(value: string | null): number | null {
  if (!value) return null;
  const v = value.trim();
  if (/^\d+(\.\d+)?$/.test(v)) return Math.ceil(parseFloat(v) * 1000);
  let ms = 0;
  const re = /(\d+(?:\.\d+)?)(ms|s|m|h)/g;
  let m: RegExpExecArray | null;
  let matched = false;
  while ((m = re.exec(v))) {
    matched = true;
    const n = parseFloat(m[1]);
    ms += m[2] === "ms" ? n : m[2] === "s" ? n * 1000 : m[2] === "m" ? n * 60_000 : n * 3_600_000;
  }
  return matched ? Math.ceil(ms) : null;
}

/** Estimation prudente : ~3.2 caractères par token en français. */
function estimateTokens(messages: AiMessage[]): number {
  return messages.reduce((sum, m) => sum + Math.ceil((m.content?.length ?? 0) / 3.2) + 8, 0);
}

/**
 * Garde en priorité absolue le prompt système (instructions & base de vérité métier)
 * et la dernière question utilisateur. L'historique récent est filtré (exclusion des
 * anciens refus de réponse pour éviter l'empoisonnement few-shot) et ajouté tant que
 * le budget de tokens le permet.
 */
function fitToBudget(
  messages: AiMessage[],
  completionReserve: number,
  tokenBudget: number = TPM_BUDGET
): AiMessage[] {
  const budget = tokenBudget - completionReserve;
  const system = messages.filter((m) => m.role === "system");
  const rest = messages.filter((m) => m.role !== "system");
  const last = rest[rest.length - 1];
  // Filtrer les refus de l'historique pour ne jamais contaminer les futures réponses
  // On conserve l'historique récent : le filtrer aggravait les contradictions
  // ("l'IA ne se souvient pas de sa réponse précédente"). Le prompt compact
  // laisse désormais assez de budget pour les 6 derniers messages.
  const history = rest.slice(0, -1);

  const kept: AiMessage[] = [];
  let used = estimateTokens(system) + (last ? estimateTokens([last]) : 0);

  for (let i = history.length - 1; i >= 0; i--) {
    let msg = history[i];
    let cost = estimateTokens([msg]);
    if (cost > 600) {
      msg = { ...msg, content: msg.content.slice(0, 1800) + "\n[…synthèse précédente abrégée…]" };
      cost = estimateTokens([msg]);
    }
    if (used + cost > budget) break;
    kept.unshift(msg);
    used += cost;
  }

  return [...system, ...kept, ...(last ? [last] : [])];
}

function extractText(payload: unknown): string {
  const data = payload as { choices?: { message?: { content?: unknown } }[] };
  const content = data?.choices?.[0]?.message?.content;
  if (typeof content === "string") return content.trim();
  if (Array.isArray(content)) {
    return content
      .map((p) => (typeof p === "string" ? p : (p as { text?: string })?.text ?? ""))
      .join("")
      .trim();
  }
  return "";
}

export function getProvider(id: string): AiProviderConfig | undefined {
  return AI_PROVIDERS.find((p) => p.id === id);
}

export function isProviderConfigured(id: string, env: Record<string, string | undefined> = process.env): boolean {
  const provider = getProvider(id);
  if (!provider) return false;
  return provider.envKeys.every((key) => Boolean(env[key] && env[key]!.trim()));
}

export function configuredProviderIds(env: Record<string, string | undefined> = process.env): string[] {
  return AI_PROVIDERS.filter((p) => isProviderConfigured(p.id, env)).map((p) => p.id);
}

export interface ChatOptions {
  messages: AiMessage[];
  /** Conservé pour compatibilité ; seul DeepSeek est autorisé. */
  provider?: string | null;
  model?: string;
  temperature?: number;
  maxTokens?: number;
  env?: Record<string, string | undefined>;
  fetchImpl?: typeof fetch;
}

/** Erreur destinée à l'utilisateur : message neutre, sans nom de fournisseur. */
export class AiGatewayError extends Error {
  constructor(
    message: string,
    readonly attempts: AiAttempt[],
    readonly retryAfterMs: number | null = null
  ) {
    super(message);
    this.name = "AiGatewayError";
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function chatCompletion(options: ChatOptions): Promise<AiResult> {
  const env = options.env ?? process.env;
  const doFetch = options.fetchImpl ?? fetch;

  // Fournisseur unique : DeepSeek. Aucun fallback Groq.
  const requestedProviderId =
    options.provider && getProvider(options.provider) ? options.provider : "deepseek";
  const provider = getProvider(requestedProviderId);
  if (!provider) {
    throw new AiGatewayError("Le service d'analyse n'est pas encore configuré.", []);
  }

  const apiKey = provider.envKeys
    .map((key) => env[key]?.trim())
    .find((value): value is string => Boolean(value));

  if (!apiKey) {
    throw new AiGatewayError(
      `Le service d'analyse n'est pas encore configuré (${provider.label}).`,
      []
    );
  }

  const raw = (options.messages ?? []).filter((m) => m && typeof m.content === "string" && m.content.trim());
  if (raw.length === 0) throw new AiGatewayError("Aucun message à envoyer.", []);

  const requested = Math.min(Math.max(options.maxTokens ?? 2000, MIN_COMPLETION), MAX_COMPLETION);
  // DeepSeek supporte un contexte large ; marge de sécurité conservée.
  const tokenBudget = 30_000;
  const messages = fitToBudget(raw, Math.min(requested, 1800), tokenBudget);
  const promptTokens = estimateTokens(messages);
  const maxTokens = Math.max(MIN_COMPLETION, Math.min(requested, tokenBudget - promptTokens));
  const temperature = options.temperature ?? 0.3;

  const order = [...provider.models];
  if (options.model && order.includes(options.model)) {
    order.splice(order.indexOf(options.model), 1);
    order.unshift(options.model);
  }

  const attempts: AiAttempt[] = [];
  const deadline = Date.now() + MAX_WAIT_MS + REQUEST_TIMEOUT_MS;

  while (Date.now() < deadline) {
    const available = order.filter((m) => cooldownLeft(m) === 0);

    if (available.length === 0) {
      const soonest = Math.min(...order.map(cooldownLeft));
      if (soonest > MAX_WAIT_MS || Date.now() + soonest > deadline) {
        throw new AiGatewayError(
          `L'assistant est très sollicité. Réessaie dans ${Math.ceil(soonest / 1000)} s.`,
          attempts,
          soonest
        );
      }
      await sleep(soonest + 250);
      continue;
    }

    let progressed = false;
    for (const model of available) {
      const body: Record<string, unknown> = {
        model,
        messages,
        max_tokens: maxTokens,
        temperature,
        stream: false,
      };
      if (model.includes("gpt-oss")) body.reasoning_effort = "low";

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
      try {
        const response = await doFetch(provider.baseUrl, {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
          body: JSON.stringify(body),
          signal: controller.signal,
        });

        if (response.ok) {
          const text = extractText(await response.json());
          if (text) return { text, provider: provider.id, model, attempts };
          attempts.push({ provider: provider.id, model, status: 200, error: "réponse vide" });
          continue;
        }

        const errText = (await response.text().catch(() => "")).replace(/\s+/g, " ").slice(0, 300);
        attempts.push({ provider: provider.id, model, status: response.status, error: errText });

        if (response.status === 429 || response.status === 413 || response.status === 503) {
          const wait =
            parseDuration(response.headers.get("retry-after")) ??
            parseDuration(response.headers.get("x-ratelimit-reset-tokens")) ??
            20_000;
          cooldowns.set(model, Date.now() + Math.min(Math.max(wait, 1000), 120_000));
          progressed = true;
          continue;
        }
        if (response.status === 401 || response.status === 403) {
          throw new AiGatewayError("Le service d'analyse est momentanément indisponible (accès refusé).", attempts);
        }
        // 400/404/5xx : on essaie le modèle suivant.
        cooldowns.set(model, Date.now() + 15_000);
        progressed = true;
      } catch (err) {
        if (err instanceof AiGatewayError) throw err;
        attempts.push({
          provider: provider.id,
          model,
          status: null,
          error: err instanceof Error ? err.message : "erreur réseau",
        });
        cooldowns.set(model, Date.now() + 5_000);
        progressed = true;
      } finally {
        clearTimeout(timer);
      }
    }
    if (!progressed) await sleep(500);
  }

  throw new AiGatewayError("L'assistant n'a pas pu répondre à temps. Réessaie dans un instant.", attempts);
}
