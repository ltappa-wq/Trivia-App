// U2. Shared data-model types — the contract every unit reads and writes.
// Mirrors the Postgres schema in supabase/migrations/0001_init.sql.

export type QuestionMode = "multiple_choice" | "type_answer" | "true_false";
export type AnswerMode = QuestionMode | "mixed";
export type Difficulty = "easy" | "medium" | "hard";
export type GameStatus = "lobby" | "active" | "ended";
export type ChallengeType = "question" | "answer";
export type ChallengeStatus = "open" | "upheld" | "rejected";
export type PlayerRole = "host" | "player" | "spectator" | "display";

export interface GameRow {
  regeneration_count?: number;
  family_friendly?: boolean;
  family_replaced_count?: number;
  id: string;
  code: string;
  host_token_hash: string;
  status: GameStatus;
  categories: string[];
  question_count: number;
  answer_mode: AnswerMode;
  answer_timer_ms?: number | null;
  auto_advance_ms?: number | null;
  auto_advance_at?: string | null;
  double_points_finale?: boolean | null;
  difficulty: Difficulty;
  /** -1 until the host starts; 0-based index into questions once live. */
  current_index: number;
  reveal_at: string | null;
  paused: boolean;
  // True while the room is showing the post-question review leaderboard (R5).
  reviewing: boolean;
  generation_progress?: number;
  generation_started_at?: string | null;
  generation_error?: string | null;
  created_at: string;
}

export interface QuestionRow {
  explanation?: string | null;
  id: string;
  game_id: string;
  index: number;
  prompt: string;
  mode: QuestionMode;
  options: string[] | null;
  correct_option: number | null;
  accepted_variants: string[] | null;
  difficulty: Difficulty;
  voided: boolean;
  correction: string | null;
}

export interface PlayerRow {
  id: string;
  game_id: string;
  username: string;
  /** SHA-256 hex of the player credential (plaintext returned once at join). */
  token_hash: string;
  score: number;
  is_spectator: boolean;
  joined_at: string;
}

export interface AnswerRow {
  id: string;
  question_id: string;
  player_id: string;
  submitted_at: string;
  raw_answer: string;
  is_correct: boolean;
  awarded_points: number;
}

export interface ChallengeRow {
  id: string;
  question_id: string;
  player_id: string;
  type: ChallengeType;
  status: ChallengeStatus;
  submitted_text: string | null;
  resolution: string | null;
  created_at: string;
}

/**
 * A row in the durable cross-game question bank. Server-side only — the bank
 * carries answer keys and is never read by a client.
 */
export interface QuestionBankRow {
  explanation?: string | null;
  id: string;
  prompt: string;
  /** Normalized prompt; unique, the exact-match dedup key. */
  prompt_norm: string;
  /**
   * Normalized canonical correct answer — the anchor for cross-game duplicate
   * detection (U2). Non-unique: two different questions may share an answer
   * (R2). Null when the row's answer key isn't derivable, in which case it
   * simply never anchors a match.
   */
  answer_norm: string | null;
  mode: QuestionMode;
  options: string[] | null;
  correct_option: number | null;
  accepted_variants: string[] | null;
  difficulty: Difficulty;
  categories: string[];
  created_at: string;
}

// --- Client-facing shapes returned by hydrate_game_state (answer keys omitted) ---

export interface LeaderboardEntry {
  id: string;
  username: string;
  score: number;
}

export interface ClientQuestion {
  index: number;
  prompt: string;
  mode: QuestionMode;
  options: string[] | null;
  voided: boolean;
}

export interface ClientGame {
  rematch_code?: string | null;
  id: string;
  code: string;
  status: GameStatus;
  answer_mode: AnswerMode;
  answer_timer_ms?: number | null;
  auto_advance_ms?: number | null;
  auto_advance_at?: string | null;
  double_points_finale?: boolean | null;
  difficulty: Difficulty;
  question_count: number;
  current_index: number;
  reveal_at: string | null;
  paused: boolean;
  // Post-question review phase (R5): answering locked, leaderboard shown.
  reviewing: boolean;
}

export interface MyAnswer {
  raw_answer: string;
  is_correct: boolean;
  points: number;
  streak: number;
}

export interface HydratedState {
  my_answer: MyAnswer | null;
  role: PlayerRole;
  game: ClientGame;
  player: { id: string; username: string; score: number } | null;
  current_question: ClientQuestion | null;
  leaderboard: LeaderboardEntry[];
}

// --- Review-phase answer reveal (reveal_answer; gated on reviewing/ended) ---

export interface RevealedAnswer {
  explanation?: string | null;
  index: number;
  mode: QuestionMode;
  options: string[] | null;
  correct_option: number | null;
  accepted_variants: string[] | null;
  correction: string | null;
}

// --- Review-phase answer distribution (answer_distribution; gated on phase) ---

export interface AnswerDistribution {
  index: number;
  mode: QuestionMode;
  options: string[] | null;
  correct_option: number | null;
  /** Total answers recorded for the current question. */
  total: number;
  /** Per-option answer counts (choice and true/false); null for type_answer. */
  counts: number[] | null;
}

// --- Review-phase question results (question_results; gated on reviewing/ended) ---

export interface QuestionResults {
  index: number;
  voided: boolean;
  /** Active (non-spectator) players in the room. */
  player_count: number;
  correct_count: number;
  wrong_count: number;
  unanswered_count: number;
  /** Usernames of players who answered correctly, fastest first. */
  correct_players: string[];
}

// --- Host adjudication view (list_open_challenges; host-only, includes keys) ---

export interface OpenChallenge {
  id: string;
  type: ChallengeType;
  submitted_text: string | null;
  challenger: string;
  question: {
    index: number;
    prompt: string;
    mode: QuestionMode;
    options: string[] | null;
    correct_option: number | null;
    accepted_variants: string[] | null;
  };
}
