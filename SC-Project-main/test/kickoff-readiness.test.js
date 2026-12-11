import test from "node:test";
import assert from "node:assert/strict";
import { kickoffReadiness } from "../shared/kickoff-readiness.js";

const readyInputs={
  hasManloadAccess:true,
  hasPlan:true,
  manloadFinalized:true,
  activityCount:15,
  phaseGroupCount:4,
  teamCount:4,
  teamRolesComplete:true,
  timelineComplete:true,
  hasProposal:true,
  proposalStale:false,
  teamProfileGenerated:true,
  teamProfileCurrent:true,
  proposalStatus:"Reviewed"
};

test("Kick-off is ready when saved Manload, team, Timeline and current Proposal are available",()=>{
  const result=kickoffReadiness(readyInputs);
  assert.equal(result.ready,true);
  assert.equal(result.blocker,null);
  assert.equal(result.checks.length,6);
});

test("Kick-off readiness points to the first missing workflow step",()=>{
  const result=kickoffReadiness({...readyInputs,hasProposal:false,timelineComplete:false});
  assert.equal(result.ready,false);
  assert.equal(result.blocker.id,"timeline");
  assert.equal(result.blocker.nextPage,"Proposal");
});

test("Kick-off blocks roleless team, stale Proposal and unsupported phase count",()=>{
  assert.equal(kickoffReadiness({...readyInputs,teamRolesComplete:false}).blocker.id,"team");
  assert.equal(kickoffReadiness({...readyInputs,proposalStale:true}).blocker.id,"proposal");
  assert.equal(kickoffReadiness({...readyInputs,phaseGroupCount:5}).blocker.id,"template");
});

test("Kick-off requires a current Team Profile after Proposal",()=>{
  const missing=kickoffReadiness({...readyInputs,teamProfileGenerated:false,teamProfileCurrent:false});
  assert.equal(missing.ready,false);
  assert.equal(missing.blocker.id,"team_profile");
  assert.equal(missing.blocker.nextPage,"Team Profile");
  const stale=kickoffReadiness({...readyInputs,teamProfileCurrent:false});
  assert.equal(stale.blocker.id,"team_profile");
});
