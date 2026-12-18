import HabiticaTool from 'knex/models/HabiticaTool';
import Webhook from 'knex/models/Webhook';
import Cron from 'knex/models/Cron';
import activeCrons from 'internal/cron/core/activeCrons';
import { sanitizeProperties, isUUID, isBoolean, optional, returnOrSendResponse } from 'utils';

const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000;


/**
 * Refreshes a Habitica tool instance by updating its expiration metadata and the expiration of all associated resources such as webhooks and crons. Validates that the tool instance is active and not expired before performing the refresh.
 * @param {Object} properties - The properties for refreshing the tool instance.
 * @param {string} properties.resourceId - The ID of the tool instance to refresh.
 * @param {string} properties.userId - The user ID of the owner of the tool instance.
 * @param {boolean} [properties.ignoreExpired=false] - Whether to refresh the tool instance even if it has expired.
 * @returns {Promise<Object>} - A success message with the new expiration date, or an error response if the tool instance is not active or has already expired.
 */
export const refreshToolInstance = async (properties) => {
  const sanitizedPayload = sanitizeProperties(properties, {
    requiredKeys: [ 'resourceId', 'userId' ],
    optionalKeys: [ 'ignoreExpired' ],
    parseBools: true,
    propertyValidations: [
      isUUID('resourceId', 'resourceId must be a valid UUID'),
      isUUID('userId', 'userId must be a valid UUID'),
      optional(isBoolean('ignoreExpired', 'ignoreExpired must be a boolean')),
    ],
  });
  if (!sanitizedPayload.valid) { return sanitizedPayload.error; }
  const { resourceId, userId, ignoreExpired } = sanitizedPayload.properties;
  const now = Date.now();

  // Obtain the tool instance.
  const selectedTool = await HabiticaTool.query()
    .alias('tool')
    .joinRelated('habitica_user')
    .where('tool.id', resourceId)
    .whereNull('tool.deleted_at')
    .where('habitica_user.user_id', userId)
    .first();

  if (!selectedTool) {
    return returnOrSendResponse(409, {
      status: 'TOOL_NOT_ACTIVE',
      message: 'This tool instance is not active.',
    });
  }

  if (!ignoreExpired && selectedTool.expires_at && selectedTool.expires_at <= now) {
    return returnOrSendResponse(410, {
      status: 'TOOL_EXPIRED',
      message: 'This tool instance has expired and cannot be refreshed. Please create a new instance to continue using this tool.',
    });
  }


  // Refresh the tool expiration metadata.
  const newExpiration = now + THIRTY_DAYS_MS;

  await HabiticaTool.transaction(async (trx) => {
    await HabiticaTool.query(trx)
      .patch({
        expires_at: newExpiration,
        last_refreshed_at: now,
        updated_at: now,
      })
      .where({ id: selectedTool.id });

    await Webhook.query(trx)
      .patch({ expires_at: newExpiration, updated_at: now })
      .where({
        resource_id: selectedTool.id,
      })
      .whereNull('deleted_at');

    await Cron.query(trx)
      .patch({ expires_at: newExpiration, updated_at: now })
      .where({
        resource_id: selectedTool.id,
      })
      .whereNull('deleted_at');
  });

  // Keep live cron state synchronized after the database refresh commits.
  const crons = await Cron.query()
    .select('id')
    .where({
      resource_id: selectedTool.id,
    })
    .whereNull('deleted_at');

  crons.forEach((cron) => {
    const activeCron = activeCrons[cron.id];
    if (activeCron?.parameters) {
      activeCron.parameters.expiresAt = newExpiration;
      activeCron.parameters.updatedAt = now;
    }
  });

  return { success: true, tool_id: selectedTool.id, expires_at: newExpiration };
};