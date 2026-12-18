import HabiticaTool from 'knex/models/HabiticaTool';
import { createEventMessage } from 'internal/eventMessages/core/createEventMessage';
import { teardownToolResources } from 'internal/habitica/methods/teardownToolResources';
import { handleQuestVotingExpirationCleanup } from 'internal/habitica/tools/questVoting/core/questVotingExpirationCleanup';


const ONE_DAY = 24 * 60 * 60 * 1000; // 1 day in milliseconds
const FIVE_DAYS = 5 * ONE_DAY; // 5 days in milliseconds
const TEN_DAYS = 10 * ONE_DAY; // 10 days in milliseconds
const TOOL_NOTIFICATION_METADATA = {
  'auto-accept-quests': {
    slugPrefix: 'auto-accept-quests',
    name: 'Auto Accept Quests',
  },
  'auto-start-quests': {
    slugPrefix: 'auto-start-quests',
    name: 'Auto Start Quests',
  },
  'party-pulse': {
    slugPrefix: 'party-pulse',
    name: 'Party Pulse',
  },
};

const TOOL_EXPIRATION_HANDLERS = {
  'quest-voting': async ({ userId, resourceId }) => {
    await handleQuestVotingExpirationCleanup({
      userId,
      resourceId,
      fromExpiration: true,
    });
  },
};


const generateMessage = alertType => `
**Greetings Adventurer!**

You have at least one tool on HabiTools that will expire in **${ alertType === 'five_days' ? '5 days' : '1 day' }**. If a tool expires, it will automatically become inactive and you will lose any data associated with it.

**Keeping tools active is extremely easy:**
- Log into [HabiTools.online](https://habitools.online/).
- Open each tool you're using and click "Refresh Expiration". That's it!

Have a great day!
`;

const handleToolExpiration = async ({ tool }) => {
  const toolSlug = tool?.tool_slug;
  const userId = tool?.habitica_user?.user_id;
  const resourceId = tool?.id;

  if (!toolSlug || !userId || !resourceId) { return; }

  const specialExpirationHandler = TOOL_EXPIRATION_HANDLERS[toolSlug];
  if (specialExpirationHandler) {
    await specialExpirationHandler({ userId, resourceId, tool });
    return;
  }

  const notification = TOOL_NOTIFICATION_METADATA[toolSlug];
  await teardownToolResources({
    userId,
    resourceId,
    notification: notification
      ? {
        ...notification,
        fromExpiration: true,
      }
      : undefined,
  });
};


export const checkAndAlert = async (parameters) => {
  const now = Date.now();
  const activeTools = await HabiticaTool.query()
    .alias('tool')
    .whereNull('deleted_at')
    .where('tool.expires_at', '<=', now + FIVE_DAYS)
    .select('id', 'habitica_user_id', 'tool_slug', 'expires_at')
    .withGraphFetched('[habitica_user]');

  const toolNotificationHistory = parameters.data?.toolNotificationHistory || {};
  const usersToAlert = {};
  for (const tool of activeTools) {
    if (tool.expires_at <= now) {
      await handleToolExpiration({ tool });
      delete toolNotificationHistory[tool.id];
      continue;
    }

    const lastNotified = toolNotificationHistory[tool.id];
    if (
      tool.expires_at <= now + FIVE_DAYS &&
      (!lastNotified || lastNotified <= now - FIVE_DAYS)
    ) {
      usersToAlert[tool.habitica_user.user_id] = 'five_days';
      toolNotificationHistory[tool.id] = now;
    }

    if (
      tool.expires_at <= now + ONE_DAY &&
      (!lastNotified || lastNotified <= now - ONE_DAY)
    ) {
      usersToAlert[tool.habitica_user.user_id] = 'one_day';
      toolNotificationHistory[tool.id] = now;
    }
  }

  Object.keys(usersToAlert).forEach((userId) => {
    const alertType = usersToAlert[userId];
    createEventMessage({
      userId: userId,
      eventSlug: `tool-expiration-alert-${ alertType }`,
      eventName: 'Tool Expiration Alert',
      messageText: generateMessage(alertType),
      shortMessage: 'Tool Expiration Alert',
      priority: 2,
      shouldNotify: true,
      shouldNotifyHabiticaViaAdmin: true,
    }).catch(() => {});
  });

  // Remove any tool IDs from the notification history that are older than 10 days:
  Object.keys(toolNotificationHistory).forEach((toolId) => {
    if (toolNotificationHistory[toolId] <= now - TEN_DAYS) {
      delete toolNotificationHistory[toolId];
    }
  });

  await parameters?.setThisCron({
    data: {
      toolNotificationHistory,
    },
  });

  return { success: true };
};
