import type { PathProgramId } from "../../catalog/domain/catalog";
import type { PianoProgressionProfileId, PianoRepertoireClass, PianoRepertoireItemId } from "../../catalog/domain/piano-catalog";
import type { StudentProfileId } from "../../identity/domain/student-profile";
import type { StudentRepertoireProgressId } from "../../learning-progress/domain/piano-progress";

export type MemberJourneyState = "READY" | "NO_ACTIVE_JOURNEY" | "NO_SUPPORTED_PATH";
export type JourneySupportState = "SUPPORTED" | "UNSUPPORTED";
export type JourneyUnsupportedReason = "ADAPTER_NOT_IMPLEMENTED";
export type JourneyGrammar = "REPERTOIRE_PIECE";

export interface JourneyPathIdentity {
  id: PathProgramId;
  key: string;
  displayName: string;
}

export interface RepertoireMilestoneProjection {
  number: number;
  code: string | null;
  label: string | null;
}

export interface RepertoirePieceProgressProjection {
  kind: "REPERTOIRE_PIECE";
  repertoireItem: {
    id: PianoRepertoireItemId;
    title: string;
    repertoireClass: PianoRepertoireClass;
  };
  achievedMilestoneCount: number;
  totalMilestoneCount: number;
  currentMilestone: RepertoireMilestoneProjection | null;
}

export interface PianoHouseJourneySummary {
  journeyId: StudentRepertoireProgressId;
  path: JourneyPathIdentity;
  definition: {
    owner: "PIANO_PROGRESSION_PROFILE";
    id: PianoProgressionProfileId;
    version: number;
  };
  track: null;
  grammar: "REPERTOIRE_PIECE";
  focus: { id: PianoRepertoireItemId; label: string; note: null };
  progress: RepertoirePieceProgressProjection;
  lastRecognizedAt: string | null;
}

export type MemberJourneySummary = PianoHouseJourneySummary;

export interface MemberJourneyPathProjection {
  path: JourneyPathIdentity;
  support: JourneySupportState;
  unsupportedReason: JourneyUnsupportedReason | null;
  journeys: MemberJourneySummary[];
}

export interface MemberJourneyProjection {
  state: MemberJourneyState;
  student: { id: StudentProfileId; displayName: string };
  paths: MemberJourneyPathProjection[];
  journeys: MemberJourneySummary[];
  asOf: string;
}
