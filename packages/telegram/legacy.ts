import { Database } from "bun:sqlite"
import { projection } from "./stats"

// The running V1 receiver only knows /state. Never write to its database or restart its login.
export function legacy(bot: number, path = import.meta.dir + "/../../.radar/" + bot + ".sqlite") {
  const source = new Database(path, { readonly: true })
  const mirror = new Database(":memory:")
  mirror.exec(`CREATE TABLE groups_seen(id INTEGER PRIMARY KEY,title TEXT,enabled_at INTEGER);
    CREATE TABLE received(group_id INTEGER,message_id INTEGER,sent_at INTEGER,source TEXT,sender_id INTEGER,
      addresses TEXT,PRIMARY KEY(group_id,message_id))`)
  const index = projection(mirror)
  const version = source.query<{ data_version: number }, []>("PRAGMA data_version")
  const messages = source.query<
    {
      group_id: number
      message_id: number
      sent_at: number
      source: string
      sender_id: number | null
      addresses: string
    },
    []
  >("SELECT * FROM received WHERE addresses!=''")
  const save = mirror.query("INSERT INTO received VALUES(?,?,?,?,?,?)")
  const group = mirror.query("INSERT INTO groups_seen VALUES(?,?,?)")
  const copy = mirror.transaction(() => {
    mirror.exec("DELETE FROM groups_seen; DELETE FROM received; DELETE FROM mention")
    for (const g of source
      .query<{ id: number; title: string; enabled_at: number | null }, []>(
        "SELECT id,title,enabled_at FROM groups_seen",
      )
      .all()) {
      group.run(g.id, g.title, g.enabled_at)
    }
    for (const m of messages.all())
      save.run(m.group_id, m.message_id, m.sent_at, m.source, m.sender_id, m.addresses)
    index.flush()
  })
  let revision = -1
  let last = 0
  return {
    update(time: number, phase: string) {
      const current = version.get()!.data_version
      if (revision !== current) {
        copy()
        revision = current
      }
      if (phase !== "接收中") index.interrupt("接收中断")
      if (time > last) {
        index.observe(time)
        last = time
      }
    },
    stats: index.stats,
    mirror,
    version: () => revision,
    close() {
      mirror.close()
      source.close()
    },
  }
}
