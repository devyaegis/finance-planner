// Messages sent in the channel while the bot was off (Discord keeps them). Returns
// them oldest first, skipping the bot's own and anything older than `days`.
async function missedMessages(channel, lastId, { now = Date.now(), days = 30, pages = 10 } = {}) {
  const missed = [];
  let after = lastId;
  for (let page = 0; page < pages; page++) {   // 100 per page
    const batch = await channel.messages.fetch({ after, limit: 100 });
    if (!batch.size) break;
    const list = [...batch.values()].sort((x, y) => (BigInt(x.id) < BigInt(y.id) ? -1 : 1));
    missed.push(...list);
    after = list[list.length - 1].id;
    if (batch.size < 100) break;
  }
  const cutoff = now - days * 86400000;
  return { all: missed, todo: missed.filter(m => !m.author.bot && m.createdTimestamp >= cutoff), newest: missed.length ? missed[missed.length - 1].id : null };
}

module.exports = { missedMessages };
