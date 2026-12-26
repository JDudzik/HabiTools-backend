import QuestVoting from 'knex/models/QuestVoting';
import { createEventMessage } from 'internal/eventMessages/core/createEventMessage';


const ensureArray = value => (Array.isArray(value) ? value : []);

export const emitSharedEventMessage = async ({ questVoting, eventSlug, eventName, messageText, shortMessage, priority = 1 }) => {
  const participants = ensureArray(questVoting?.participants);

  await Promise.all(participants.map(async (participant) => {
    if (!participant?.userId) { return; }

    await createEventMessage({
      userId: participant.userId,
      resourceId: questVoting.id,
      eventSlug,
      eventName,
      messageText,
      shortMessage,
      priority,
    }).catch(() => {});
  }));
};

export const removeParticipantFromQuestVoting = async ({ questVoting, userId }) => {
  const updatedParticipants = ensureArray(questVoting.participants)
    .filter(item => item?.userId !== userId);

  if (updatedParticipants.length === 0) {
    await QuestVoting.query().deleteById(questVoting.id);
    return {
      deletedQuestVoting: true,
      questVoting: null,
      participants: [],
    };
  }

  const nextLeader = questVoting.leader_user_id === userId
    ? updatedParticipants.find(item => item?.habiticaUserId === questVoting.leader_habitica_user_id) || null
    : null;

  const patch = {
    updated_at: Date.now(),
    participants: updatedParticipants,
  };

  if (questVoting.leader_user_id === userId) {
    patch.leader_user_id = nextLeader?.userId || null;
    patch.leader_habitica_user_id = nextLeader?.habiticaUserId || null;
    patch.leader_tool_resource_id = nextLeader?.toolResourceId || null;
    patch.paused = true;
  }

  const updatedQuestVoting = await QuestVoting.query().patchAndFetchById(questVoting.id, patch);

  return {
    deletedQuestVoting: false,
    questVoting: updatedQuestVoting,
    participants: updatedParticipants,
  };
};
