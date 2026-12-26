const habitoolsUrl = process.env.FRONTEND_HOST;

export default `
### [**HabiTools Quest Voting**](${ habitoolsUrl }):\n\n---\n
Greetings adventurers! This is an automated message to let you know that your party leader has enabled **Quest Voting** for your party!\n
**How it works**:
- A ballot with 4 randomly chosen quests has been posted to the party chat. Vote for the quest you want to play next. When the current quest ends (or in 1 hour if you aren't in a quest), the option with the most votes will automatically be opened. A new ballot will then be posted for the follow-up quest, and the cycle repeats.
- If your party leader has enabled _Secure Mode_, then you will need to link your Habitica account to [**HabiTools**](${ habitoolsUrl }) in order to be able to vote.
- Quests come from volunteers! If you want to let your inventory of quests be a part of the roster, make sure to visit HabiTools and enable the [**Quest Voting Tool**](${ habitoolsUrl }/tools/quest-voting/).
`;