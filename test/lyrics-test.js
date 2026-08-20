// Tests for the lyrics half of the widget. Lyrics.js has no Qt in it, so the
// query building, the LRC parser, the record picker and the line lookup all
// run here: `node test/lyrics-test.js`.

const assert = require("assert")
const L = require("../Lyrics.js")

// ---------------------------------------------------------------- the query
{
  assert.strictEqual(L.queryFor("", "Radiohead", "Pablo Honey", 238), null)
  assert.strictEqual(L.queryFor("Creep", "", "Pablo Honey", 238), null)

  const q = L.queryFor("  Creep  ", "Radiohead", "Pablo Honey", 238.6)
  assert.strictEqual(q.track, "Creep")
  assert.strictEqual(q.artist, "Radiohead")
  assert.strictEqual(q.duration, "239")

  // A length the player has not published yet is left out rather than sent
  // as a zero, which would make the exact lookup miss every time.
  assert.strictEqual(L.queryFor("Creep", "Radiohead", "", 0).duration, "")

  // The key is what a late reply is checked against, so it has to change
  // whenever any part of the query does.
  assert.notStrictEqual(L.queryKey(q), L.queryKey(L.queryFor("Creep", "Radiohead", "Pablo Honey", 200)))
  assert.strictEqual(L.queryKey(null), "")
}

// ----------------------------------------------------------- title cleaning
{
  // Edition suffixes are what stop LRCLIB's copy of a song from matching.
  assert.strictEqual(L.simplifyTitle("Bohemian Rhapsody - 2011 Remaster"), "Bohemian Rhapsody")
  assert.strictEqual(L.simplifyTitle("Time (Alternate Version)"), "Time")
  assert.strictEqual(L.simplifyTitle("Money (Live) (2011 Remastered Version)"), "Money")
  assert.strictEqual(L.simplifyTitle("Whole Lotta Love - Radio Edit"), "Whole Lotta Love")

  // A dash or a bracket that is part of the title stays. Cutting these would
  // make the fallback search worse than the exact lookup it backs up.
  assert.strictEqual(L.simplifyTitle("Marie - A Song For You"), "Marie - A Song For You")
  assert.strictEqual(L.simplifyTitle("Sgt. Pepper's Lonely Hearts Club Band (Reprise)"),
                     "Sgt. Pepper's Lonely Hearts Club Band (Reprise)")
  // Nothing to cut must still leave a usable title, never an empty one.
  assert.strictEqual(L.simplifyTitle("Remaster"), "Remaster")
}

// --------------------------------------------------------------- LRC format
{
  const lrc = [
    "[ar:Radiohead]",
    "[ti:Creep]",
    "[00:19.16] When you were here before",
    "[00:24.09]Couldn't look you in the eye",
    "[00:29.2]You're just like an angel",
    "[01:02.500]I wish I was special",
    "[00:35.00]",
    "not a lyric line at all"
  ].join("\n")

  const lines = L.parseLrc(lrc)
  assert.strictEqual(lines.length, 5)
  // Sorted by time no matter what order the file was in.
  assert.deepStrictEqual(lines.map(l => l.time), [19.16, 24.09, 29.2, 35, 62.5])
  assert.strictEqual(lines[0].text, "When you were here before")
  // A stamped line with nothing on it is a gap in the singing; the panel
  // draws it as a rest, so it has to survive parsing.
  assert.strictEqual(lines[3].text, "")

  // One line, several stamps — a chorus written once and pointed at twice.
  const chorus = L.parseLrc("[00:10.00][01:10.00]But I'm a creep")
  assert.deepStrictEqual(chorus.map(l => l.time), [10, 70])
  assert.strictEqual(chorus[0].text, chorus[1].text)

  // The offset tag shifts the whole file. Positive means sooner, so it comes
  // off the stamps.
  const shifted = L.parseLrc("[offset:+500]\n[00:10.00]a\n[00:20.00]b")
  assert.deepStrictEqual(shifted.map(l => l.time), [9.5, 19.5])
  // And a wild offset cannot park every line outside the song.
  assert.strictEqual(L.parseLrc("[offset:-99999999]\n[00:10.00]a")[0].time, 40)

  // Metadata only, or nothing at all, is not lyrics.
  assert.strictEqual(L.parseLrc("[ar:Someone]\n[ti:Something]").length, 0)
  assert.strictEqual(L.parseLrc("").length, 0)
  assert.strictEqual(L.parseLrc(null).length, 0)
}

// ------------------------------------------------------------ hostile input
{
  // Lyrics are text somebody else uploaded, on its way into a Text item.
  assert.strictEqual(L.sanitize("hello world"), "hello world")
  // A control character becomes a space rather than joining the words
  // either side of it, so a line always reads as the words it contains.
  assert.strictEqual(L.sanitize("hello\u0000\u0007world"), "hello world")
  assert.strictEqual(L.sanitize("a\tb"), "a b")
  // A bidi override would let a line render as text it does not contain,
  // and a line separator would split one lyric into two.
  assert.strictEqual(L.sanitize("right\u202Eleft"), "rightleft")
  assert.strictEqual(L.sanitize("a\u2028b"), "ab")
  assert.strictEqual(L.sanitize("  spaced   out  "), "spaced out")
  assert.ok(L.sanitize("x".repeat(5000)).length <= 300)

  // A file of nothing but lines cannot become a list of nothing but lines.
  const flood = Array.from({ length: 9000 }, (_, i) => `[00:${String(i % 60).padStart(2, "0")}.00]x`).join("\n")
  assert.ok(L.parseLrc(flood).length <= 2000)
}

// ------------------------------------------------------------ the reply body
{
  const body = kind => header => header + "\n" + JSON.stringify(kind)

  // Nothing found is a real answer, not a failure.
  assert.strictEqual(L.parseResponse("KIND NONE\n").kind, "none")
  // And neither a truncated body nor a header the script did not write is.
  assert.strictEqual(L.parseResponse("").kind, "none")
  assert.strictEqual(L.parseResponse("KIND GET\n{not json").kind, "none")
  assert.strictEqual(L.parseResponse("garbage\n{}").kind, "none")

  const synced = body({
    trackName: "Creep", artistName: "Radiohead", duration: 239,
    syncedLyrics: "[00:19.16]When you were here before",
    plainLyrics: "When you were here before"
  })("KIND GET")
  const got = L.parseResponse(synced, 239)
  assert.strictEqual(got.kind, "synced")
  assert.strictEqual(got.lines.length, 1)
  assert.strictEqual(got.record.artist, "Radiohead")

  // Timings beat none, so a record with both is read as synced.
  const plainOnly = body({ trackName: "X", plainLyrics: "a\nb\n\n" })("KIND GET")
  const plain = L.parseResponse(plainOnly, 0)
  assert.strictEqual(plain.kind, "plain")
  assert.deepStrictEqual(plain.lines.map(l => l.text), ["a", "b"])
  assert.ok(plain.lines.every(l => l.time === -1))

  assert.strictEqual(L.parseResponse(body({ instrumental: true })("KIND GET")).kind, "instrumental")
  assert.strictEqual(L.parseResponse(body({ trackName: "X" })("KIND GET")).kind, "none")
}

// ------------------------------------------------------- picking from search
{
  const single = { duration: 180, syncedLyrics: "[00:01.00]a" }
  const album = { duration: 240, syncedLyrics: "[00:01.00]b" }
  const words = { duration: 241, plainLyrics: "c" }

  // Closest length wins, which is what separates the album cut from the
  // single edit when both carry timings.
  assert.strictEqual(L.pickRecord([single, album], 239), album)
  assert.strictEqual(L.pickRecord([single, album], 181), single)
  // Timings win over a much closer unsynced match.
  assert.strictEqual(L.pickRecord([album, words], 241), album)
  // Records with neither are not candidates at all.
  assert.strictEqual(L.pickRecord([{ duration: 239 }], 239), null)
  assert.strictEqual(L.pickRecord([], 239), null)

  // A search page reaching back through the whole catalogue is not read to
  // the end; scanning it is the price of every track change.
  const huge = Array.from({ length: 500 }, () => ({ duration: 1, plainLyrics: "z" }))
  huge.push(album)
  assert.notStrictEqual(L.pickRecord(huge, 240), album)
}

// -------------------------------------------------------- following the song
{
  const lines = L.parseLrc("[00:10.00]a\n[00:20.00]b\n[00:30.00]c")

  // Before the first stamp is the intro: nothing is lit.
  assert.strictEqual(L.activeIndex(lines, 0), -1)
  assert.strictEqual(L.activeIndex(lines, 9.99), -1)
  // A line lights the instant its stamp passes and stays lit until the next.
  assert.strictEqual(L.activeIndex(lines, 10), 0)
  assert.strictEqual(L.activeIndex(lines, 19.99), 0)
  assert.strictEqual(L.activeIndex(lines, 20), 1)
  // And the last one holds to the end of the track.
  assert.strictEqual(L.activeIndex(lines, 6000), 2)

  assert.strictEqual(L.activeIndex([], 10), -1)
  // Unsynced lyrics have no clock to follow.
  assert.strictEqual(L.activeIndex(L.parsePlain("a\nb"), 10), -1)

  assert.strictEqual(L.timeToNext(lines, 0, 12), 8)
  assert.strictEqual(L.timeToNext(lines, -1, 3), 7)
  assert.strictEqual(L.timeToNext(lines, 2, 40), -1)
}

// ------------------------------------------------------------- the fetch itself
{
  const script = L.fetchScript()
  // Every field reaches curl as a positional argument it url-encodes itself,
  // which is the whole reason a track named `"; rm -rf ~` is only a name.
  assert.ok(script.includes('--data-urlencode "track_name=$1"'))
  assert.ok(script.includes('--data-urlencode "artist_name=$2"'))
  assert.ok(!/\$\{?[0-9]/.test(script.split("\n").filter(l => l.includes("eval")).join("")))
  // Bounded on the wire, bounded again on disk, and pinned to one host.
  assert.ok(script.includes('--max-redirs 0'))
  assert.ok(script.includes('--proto "=https"'))
  assert.ok(script.includes('--max-filesize "$max"'))
  assert.ok(script.includes("https://lrclib.net/api/get"))
  assert.ok(script.includes("https://lrclib.net/api/search"))
}

console.log("lyrics-test: ok")
