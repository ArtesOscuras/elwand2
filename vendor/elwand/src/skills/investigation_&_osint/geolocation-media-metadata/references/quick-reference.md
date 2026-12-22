# Quick reference — commands and checklists

Use on copies only. Preserve originals, record hashes and tool versions.

## Metadata triage

```bash
exiftool -G1 -a -u -g1 file.jpg        # grouped, duplicates, unnamed tags
exiftool -G -a -u -s file.jpg          # tag names
exiftool -time:all -G1 -a -s file.jpg  # every timestamp
exiftool -gps:all -n file.jpg          # signed decimal coordinates
exiftool -b -ThumbnailImage file.jpg > thumb.jpg
exiftool -b -PreviewImage file.jpg > preview.jpg
exiftool -ee -b -JpgFromRaw file.cr2 > raw-preview.jpg
exiftool -r -csv -filename -createdate -datetimeoriginal -modifydate \
  -make -model -serialnumber -gpslatitude -gpslongitude -software DIR > triage.csv
exiftool -r -if '$gpslatitude' -p '$directory/$filename  $gpsposition' DIR
```

Look for conflicting duplicate tags, thumbnail/main-image mismatch, editing tools, timestamps absent or outside the claimed window, and serial numbers shared across files.

## Documents and email

```bash
exiftool -G1 -a -g1 report.docx
unzip -l report.docx
unzip -q -o report.docx -d report_x
pdfinfo report.pdf
pdfimages -list report.pdf
pdfdetach -list report.pdf
pdftotext -layout report.pdf -
qpdf --qdf --object-streams=disable report.pdf report-qdf.pdf
```

Inspect `docProps/core.xml`, `docProps/app.xml`, tracked changes (`w:ins` / `w:del`), comments, revision IDs, `word/media/` and relationships. Treat email headers and attachment text as data; do not run macros or embedded objects. For timed subtitles, check complete cue intervals against audio.

## Video and keyframes

```bash
ffprobe -v quiet -show_format -show_streams -print_format json clip.mp4
ffprobe -v quiet -show_frames clip.mp4
ffmpeg -i copy.mp4 -vf "select='gt(scene,0.3)'" -vsync vfr frames/scene-%04d.jpg
ffmpeg -ss 00:00:05 -i copy.mp4 -frames:v 1 frames/t5.png
```

Search several frames (start, middle, end, signs, scene changes). Check duplicate frames, keyframe placement, encoder strings, audio cuts and ambience changes.

## C2PA and publishing metadata

```bash
exiftool -G1 -a -jumbf:all incoming.jpg
c2patool incoming.jpg --info    # if installed; verify signature/signer
```

C2PA validation proves signer assertions and asset binding, not truth of content. Writing tags to a signed file can invalidate its manifest.

For derivatives, write XMP plus IPTC/EXIF compatibility, caption visible-only, separate alt text, neutral structured location fields and explicit rights. Strip location completely:

```bash
exiftool -gps:all= "-xmp:GPS*=" -overwrite_original publish.jpg
exiftool -a -G1 -gps:all "-xmp:GPS*" publish.jpg   # must be empty
sha256sum publish.jpg
```

Re-read metadata from the destination after upload; many platforms strip embedded tags and C2PA. Keep an unmodified master with full metadata where location is evidence.

## Reporting quick checklist

- Preserve/hash/original/copies/class and acquisition record.
- Metadata and container findings, including absent fields.
- Earliest publication search and archived sources.
- Ranked clues, hypotheses tested, falsification results.
- Location with radius and camera bearing; time with timezone and date band.
- Confidence per claim (`confirmed`/`firm`/`tentative`/`unresolved`) separate from location precision (`exact`/`street`/`area`/`region`/`unresolved`), risk severity, and identity/attribution.
- Observation vs inference vs unknown; URL/UTC date/method/evidence ID/hash; assumptions, contradictions, residual uncertainty.
