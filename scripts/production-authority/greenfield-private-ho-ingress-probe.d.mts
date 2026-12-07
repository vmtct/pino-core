export interface PrivateHoTeamBinding {
  fetch(request: Request): Promise<Response>;
}

export function probePrivateHoIngress(team: PrivateHoTeamBinding, candidate: {
  founderSession: string;
  managerSession: string;
  founderId: string;
  centerId: string;
}): Promise<{
  status: "PRIVATE_HO_INGRESS_CHECKS_PASSED";
  releaseAuthorized: false;
}>;
