
import User from 'knex/models/User';


export const stripeWebhookCustomerCreated = async ({ eventData, userObj }) => {
  if (userObj) {
    return userObj;
  }

  const userId = eventData?.metadata?.user_id;
  if (userId) {
    const userById = await User.query()
      .where('id', userId)
      .first();

    if (userById) {
      if (!userById.stripe_customer_id) {
        await User.query()
          .where('id', userById.id)
          .patch({ stripe_customer_id: eventData.id });
      }

      return await User.query()
        .where('id', userById.id)
        .first();
    }
  }

  if (eventData?.email) {
    const userByEmail = await User.query()
      .whereRaw('LOWER(email) = ?', [ eventData.email.toLowerCase() ])
      .first();

    if (userByEmail && !userByEmail.stripe_customer_id) {
      await User.query()
        .where('id', userByEmail.id)
        .patch({ stripe_customer_id: eventData.id });

      return await User.query()
        .where('id', userByEmail.id)
        .first();
    }
  }

  throw [
    new Error(`A user was created on Stripe, but does not exist in the database: ${ eventData.id }, email: ${ eventData.email }`),
    'stripeWebhookCustomerCreated',
  ];
};