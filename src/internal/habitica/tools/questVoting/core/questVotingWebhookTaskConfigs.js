import { runQuestVotingLifecycleCheck } from './questVotingCore';
import { handleQuestVotingCleanup } from './questVotingCleanup';
import { handleApiAnalytic } from 'utils';


export const questVotingWebhookTaskConfigs = {
  'quest-voting-party-webhook': {
    options: {},

    execute: async (parameters, webhookData) => {
      handleApiAnalytic(undefined, 'QV:webhook_triggered', { parameters, webhookData });
      if (webhookData?.type === 'questFinished') {
        await runQuestVotingLifecycleCheck({
          resourceId: parameters.resource_id,
          source: 'webhook',
        });
      }
      return { success: true };
    },

    create: (_parameters) => {},
    modify: (_parameters) => {},

    remove: async (parameters, cleanupData) => {
      if (!cleanupData?.fromExpiration) { return; }

      await handleQuestVotingCleanup({
        userId: parameters?.user_id || parameters?.userId,
        resourceId: parameters?.resource_id || parameters?.resourceId,
        fromExpiration: true,
      });
    },
  },
};
