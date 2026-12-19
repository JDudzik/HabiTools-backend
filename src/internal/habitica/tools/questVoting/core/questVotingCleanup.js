import HabiticaTool from 'knex/models/HabiticaTool';
import QuestVoting from 'knex/models/QuestVoting';
import Webhook from 'knex/models/Webhook';
import Cron from 'knex/models/Cron';
import { callHabiticaApi } from 'internal/habitica/helpers/callHabiticaApi';
import { getLinkedHabiticaUser } from 'internal/habitica/core/getLinkedHabiticaUser';
import { createEventMessage } from 'internal/eventMessages/core/createEventMessage';
import questVotingFailedBallotLeaderExpiredMessage from 'internal/habitica/core/content/questVotingFailedBallotLeaderExpiredMessage';
import questVotingFailedBallotLeaderDisabledMessage from 'internal/habitica/core/content/questVotingFailedBallotLeaderDisabledMessage';
import { emitSharedEventMessage, removeParticipantFromQuestVoting } from './questVotingCore';
import { posthogCapture } from 'utils';
import { sendPartyMessage } from '../helpers/sendPartyMessage';


const TOOL_SLUG = 'quest-voting';

const removeExternalWebhooks = async ({ resourceId }) => {
  const relatedWebhooks = await Webhook.query()
    .where('resource_id', resourceId)
    .whereNull('deleted_at');

  for (const webhook of relatedWebhooks) {
    const habiticaWebhookId = webhook?.data?.habiticaWebhookId;
    const habiticaUserId = webhook?.data?.habiticaUserId;

    if (!habiticaWebhookId || !habiticaUserId) { continue; }

    await callHabiticaApi({
      method: 'DELETE',
      path: `/user/webhook/${ habiticaWebhookId }`,
      habiticaUserId,
      retryConfig: {
        retryOnNetworkError: true,
        retryOnRateLimit: true,
      },
    }).catch(() => {});
  }
};

const removeToolResources = async ({ resourceId }) => {
  if (!resourceId) { return; }

  await removeExternalWebhooks({ resourceId }).catch(() => {});

  await Webhook.query()
    .where('resource_id', resourceId)
    .whereNull('deleted_at')
    .del()
    .catch(() => {});

  await Cron.query()
    .where('resource_id', resourceId)
    .whereNull('deleted_at')
    .del()
    .catch(() => {});

  await HabiticaTool.query()
    .where('id', resourceId)
    .where('tool_slug', TOOL_SLUG)
    .whereNull('deleted_at')
    .del()
    .catch(() => {});
};

const getParticipantUserId = ({ questVoting, userId, resourceId }) => {
  if (userId) { return userId; }

  const participant = (questVoting?.participants || []).find(item => item?.toolResourceId === resourceId);
  return participant?.userId || null;
};

const findQuestVoting = async ({ userId, resourceId }) => {
  let questVoting = null;

  if (resourceId) {
    questVoting = await QuestVoting.query()
      .where('leader_tool_resource_id', resourceId)
      .whereNull('deleted_at')
      .first();
  }

  if (!questVoting) {
    const rows = await QuestVoting.query().whereNull('deleted_at');
    questVoting = rows.find((row) => {
      return (row?.participants || []).some((item) => {
        return (resourceId && item?.toolResourceId === resourceId) || (userId && item?.userId === userId);
      });
    }) || null;
  }

  return questVoting;
};

const getCleanupContent = ({ fromExpiration, reason }) => {
  if (fromExpiration) {
    return {
      source: 'expiration',
      rosterMessageText: 'because their tool expired.',
      rosterShortMessage: 'A user was removed from the roster due to expiration.',
      userEventSlug: 'quest-voting-expired',
      userEventName: 'Quest Voting Expired',
      userMessageText: 'The tool **Quest Voting** has expired because it was not refreshed in time. Re-enable it from the tool page to continue.',
      userShortMessage: 'Quest Voting has expired.',
      shouldNotifyHabiticaViaAdmin: true,
      leaderPartyMessage: questVotingFailedBallotLeaderExpiredMessage,
    };
  }

  if (reason === 'party-mismatch') {
    return {
      source: 'party-mismatch',
      rosterMessageText: 'because they are no longer in this party.',
      rosterShortMessage: 'A user was removed from the roster after changing parties.',
      userEventSlug: 'quest-voting-tool-disabled',
      userEventName: 'Quest Voting Tool Disabled',
      userMessageText: 'Your **Quest Voting** tool was disabled because you are no longer in the party tied to this roster. You can re-enable it after joining the desired party.',
      userShortMessage: 'Quest Voting was disabled.',
      shouldNotifyHabiticaViaAdmin: true,
      leaderPartyMessage: questVotingFailedBallotLeaderDisabledMessage,
    };
  }

  return {
    source: 'manual',
    rosterMessageText: 'because their tool was disabled.',
    rosterShortMessage: 'A user was removed from the roster.',
    userEventSlug: 'quest-voting-tool-disabled',
    userEventName: 'Quest Voting Tool Disabled',
    userMessageText: 'Your **Quest Voting** tool was disabled. Re-enable it from the tool page at any time.',
    userShortMessage: 'Quest Voting was disabled.',
    shouldNotifyHabiticaViaAdmin: false,
    leaderPartyMessage: questVotingFailedBallotLeaderDisabledMessage,
  };
};

export const handleQuestVotingCleanup = async ({ userId, resourceId, fromExpiration = false, reason = 'manual' }) => {
  if (!resourceId && !userId) {
    return { success: true, skipped: 'missing-identifiers' };
  }

  const tool = resourceId
    ? await HabiticaTool.query()
      .where('id', resourceId)
      .where('tool_slug', TOOL_SLUG)
      .whereNull('deleted_at')
      .first()
    : null;

  const questVoting = await findQuestVoting({ userId, resourceId });
  const cleanupContent = getCleanupContent({ fromExpiration, reason });

  if (questVoting) {
    const participantUserId = getParticipantUserId({ questVoting, userId, resourceId });

    if (participantUserId) {
      const linked = await getLinkedHabiticaUser({ userId: participantUserId, forceRefresh: false }).catch(() => null);
      const username = linked?.code
        ? 'A user'
        : (linked?.habitica_user_data?.username || 'A user');

      await removeParticipantFromQuestVoting({
        questVoting,
        userId: participantUserId,
      });

      await emitSharedEventMessage({
        questVoting: questVoting,
        eventSlug: 'quest-voting-roster-left',
        eventName: 'Roster Updated',
        messageText: `${ username } was removed from the Quest Voting roster ${ cleanupContent.rosterMessageText }`,
        shortMessage: cleanupContent.rosterShortMessage,
        priority: 1,
      });

      if (questVoting.leader_user_id === participantUserId && !linked?.code && cleanupContent.leaderPartyMessage) {
        await sendPartyMessage({
          userId: participantUserId,
          habiticaUserId: linked?.habitica_user_id,
          message: cleanupContent.leaderPartyMessage,
        });
      }

      await posthogCapture({
        userId: participantUserId,
        event: 'tool toggled',
        properties: {
          habitica_username: linked?.habitica_user_data?.username || null,
          habitica_email: linked?.habitica_user_data?.email || null,
          tool_slug: TOOL_SLUG,
          enabled: false,
          source: cleanupContent.source,
        },
      });

      await createEventMessage({
        userId: participantUserId,
        eventSlug: cleanupContent.userEventSlug,
        eventName: cleanupContent.userEventName,
        messageText: cleanupContent.userMessageText,
        shortMessage: cleanupContent.userShortMessage,
        shouldNotify: true,
        shouldNotifyHabiticaViaAdmin: cleanupContent.shouldNotifyHabiticaViaAdmin,
        priority: 2,
      }).catch(() => {});
    }
  }

  const resolvedResourceId = resourceId || tool?.id;
  if (resolvedResourceId) {
    await removeToolResources({ resourceId: resolvedResourceId });
  }

  return { success: true };
};

export const runQuestVotingPartyMembershipCheck = async ({ userId, resourceId }) => {
  if (!resourceId && !userId) {
    return { success: true, skipped: 'missing-identifiers' };
  }

  const questVoting = await findQuestVoting({ userId, resourceId });
  if (!questVoting) {
    return { success: true, skipped: 'quest-voting-row-not-found' };
  }

  const participantUserId = getParticipantUserId({ questVoting, userId, resourceId });
  if (!participantUserId) {
    return { success: true, skipped: 'participant-not-found' };
  }

  const linkedUser = await getLinkedHabiticaUser({ userId: participantUserId, forceRefresh: true }).catch(() => null);
  if (linkedUser?.code) {
    return { success: true, skipped: 'linked-user-unavailable' };
  }

  const currentPartyId = linkedUser?.habitica_user_data?.party?._id || null;
  const isMatchingParty = !!currentPartyId && currentPartyId === questVoting.party_habitica_id;

  if (isMatchingParty) {
    return { success: true, skipped: 'party-unchanged' };
  }

  await handleQuestVotingCleanup({
    userId: participantUserId,
    resourceId,
    fromExpiration: false,
    reason: 'party-mismatch',
  });

  return { success: true };
};
