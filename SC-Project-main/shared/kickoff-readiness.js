export function kickoffReadiness({
  hasManloadAccess=true,
  hasPlan=false,
  manloadFinalized=false,
  activityCount=0,
  phaseGroupCount=0,
  teamCount=0,
  teamRolesComplete=false,
  timelineComplete=false,
  hasProposal=false,
  proposalStale=false,
  teamProfileGenerated=false,
  teamProfileCurrent=false,
  proposalStatus="Draft"
}={}){
  const checks=[
    {
      id:"manload",
      label:"Manload",
      ready:hasManloadAccess&&hasPlan&&manloadFinalized&&activityCount>0,
      detail:!hasManloadAccess?"Manload access is required.":!hasPlan||!activityCount?"Save project scope and activities in Manload.":manloadFinalized?`${activityCount} activities · finalized`:"Finalize Manload before creating the presentation.",
      nextPage:"Manload"
    },
    {
      id:"team",
      label:"Team and roles",
      ready:teamCount>0&&teamRolesComplete,
      detail:teamCount===0?"Assign at least one team member in Manload.":teamRolesComplete?`${teamCount} assigned team members`:"Add a role to each assigned team member in Manload.",
      nextPage:"Manload"
    },
    {
      id:"timeline",
      label:"Timeline",
      ready:activityCount>0&&timelineComplete,
      detail:timelineComplete?"All activity dates are saved.":"Complete and save the dates for every activity in Proposal → Timeline.",
      nextPage:"Proposal"
    },
    {
      id:"proposal",
      label:"Proposal",
      ready:hasProposal&&!proposalStale,
      detail:!hasProposal?"Create and save a Proposal draft first.":proposalStale?"The latest Proposal does not match the current Manload or Timeline. Create a new draft.":`Current saved Proposal · ${proposalStatus}`,
      nextPage:"Proposal"
    },
    {
      id:"team_profile",
      label:"Team Profile",
      ready:teamProfileGenerated&&teamProfileCurrent,
      detail:!teamProfileGenerated?"Generate and download the project Team Profile before Kick-off.":teamProfileCurrent?"Current Team Profile generated for the saved project team.":"The project team or profile details changed. Generate the Team Profile again.",
      nextPage:"Team Profile"
    },
    {
      id:"template",
      label:"Presentation template",
      ready:phaseGroupCount>=1&&phaseGroupCount<=4,
      detail:phaseGroupCount>4?"The reference presentation supports up to 4 phase groups.":phaseGroupCount===0?"Add at least one phase group in Manload.":`${phaseGroupCount} phase groups · supports 1–4`,
      nextPage:"Manload"
    }
  ];
  const blocker=checks.find(check=>!check.ready)||null;
  return {checks,ready:!blocker,blocker};
}
