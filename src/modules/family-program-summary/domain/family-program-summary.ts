export type FamilyProgramSummaryState = "AVAILABLE" | "EMPTY";

export interface FamilyProgramSummaryItem {
  programKey: "pianohouse";
  programLabel: string;
  currentItemLabel: string;
  achievedMilestoneCount: number;
  totalMilestoneCount: number;
  currentMilestoneLabel: string | null;
  lastRecognizedAt: string | null;
}

export interface FamilyProgramSummaryProjection {
  state: FamilyProgramSummaryState;
  programs: FamilyProgramSummaryItem[];
  asOf: string;
}
