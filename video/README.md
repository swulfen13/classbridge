# The ClassBridge film

```
node video/render.mjs                        # the whole film, into submission/
node video/render.mjs --scene s03            # one scene with sound, into video/out/
node video/render.mjs --draft                # fast version, into video/out/
node video/render.mjs --stills s03:4.5,s05:2 # single pictures, into video/frames/
```

Result: `classbridge-demo.mp4`, `classbridge-demo.srt` and `classbridge-thumb.png`.

## What it needs

Windows with Chrome and ffmpeg, `npm install`, [Kokoro](https://github.com/hexgrad/kokoro) in a folder with `say.py` and
`.venv` (set `KOKORO_DIR`), and the German Windows voices Stefan and Katja. Spoken lines are kept in `video/vo`, so
voices are only needed for new or changed lines.

## How it works

- `story.mjs` holds the script. The length of each scene follows from the length of the spoken lines.
- `film.ts` shows the real teacher and student views from `src/`, moved by a virtual camera. Every frame is a
  function of its time: the clock is stopped, animations are set to the frame's time, then a picture is taken.
  Two renders look the same, but a few frames can differ in values the eye cannot see.
- `audio.mjs` mixes the voices and creates the interface sounds in code. There is no music.

## What is scripted

The lesson, its translations, the spoken German and the sign input are scripted. The points in the sign scene are a
drawing of the idea, not a recorded sign.

## Sources and licences

| Part | Source |
|---|---|
| English voice | Kokoro-82M, voice `af_heart`, Apache 2.0, generated locally |
| German voices | Microsoft Stefan and Katja, part of Windows |
| Sounds | made by `audio.mjs` |
| Gabarito, Atkinson Hyperlegible Next, Noto Sans, Noto Sans Arabic | OFL 1.1 |
