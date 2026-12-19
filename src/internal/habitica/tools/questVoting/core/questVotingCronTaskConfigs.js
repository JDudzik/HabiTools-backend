import { runQuestVotingLifecycleCheck } from './questVotingCore';
import { handleQuestVotingCleanup, runQuestVotingPartyMembershipCheck } from './questVotingCleanup';


export const questVotingCronTaskConfigs = {
  'quest-voting-hourly-check': {
    schedule: 'SEC(0) MIN(0) * * * *',

    job: async (parameters, _cronData) => {
      await runQuestVotingLifecycleCheck({
        resourceId: parameters.resourceId,
        source: 'cron',
      });
    },

    cleanup: async (parameters, cleanupData) => {
      if (!cleanupData?.fromExpiration) { return; }

      await handleQuestVotingCleanup({
        userId: parameters?.userId || parameters?.user_id,
        resourceId: parameters?.resourceId || parameters?.resource_id,
        fromExpiration: true,
      });
    },
  },
  'quest-voting-party-membership-check': {
    schedule: 'SEC(0) MIN(0) */6 * * *',

    job: async (parameters, _cronData) => {
      await runQuestVotingPartyMembershipCheck({
        userId: parameters?.userId || parameters?.user_id,
        resourceId: parameters?.resourceId || parameters?.resource_id,
      });
    },

    cleanup: async (parameters, cleanupData) => {
      if (!cleanupData?.fromExpiration) { return; }

      await handleQuestVotingCleanup({
        userId: parameters?.userId || parameters?.user_id,
        resourceId: parameters?.resourceId || parameters?.resource_id,
        fromExpiration: true,
      });
    },
  },
};
