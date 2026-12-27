# Speaks German lines with a voice that is installed in Windows (Stefan, Katja) and writes the time of every word next to it.
# Usage: powershell -File german.ps1 jobs.json     jobs: [{ "text", "voice", "rate", "wav", "words" }]
param([string]$Jobs)
$ErrorActionPreference = "Stop"
Add-Type -AssemblyName System.Runtime.WindowsRuntime
[void][Windows.Media.SpeechSynthesis.SpeechSynthesizer, Windows.Media.SpeechSynthesis, ContentType = WindowsRuntime]
$asTask = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq "AsTask" -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1' } | Select-Object -First 1
foreach ($job in (Get-Content -Raw -Encoding UTF8 $Jobs | ConvertFrom-Json)) {
  $synth = New-Object Windows.Media.SpeechSynthesis.SpeechSynthesizer
  $voice = [Windows.Media.SpeechSynthesis.SpeechSynthesizer]::AllVoices | Where-Object { $_.DisplayName -like "*$($job.voice)*" -and $_.Language -eq "de-DE" } | Select-Object -First 1
  if (-not $voice) { throw "Voice $($job.voice) (de-DE) is not installed" }
  $synth.Voice = $voice
  $synth.Options.SpeakingRate = $job.rate
  $synth.Options.IncludeWordBoundaryMetadata = $true
  $task = $asTask.MakeGenericMethod([Windows.Media.SpeechSynthesis.SpeechSynthesisStream]).Invoke($null, @($synth.SynthesizeTextToStreamAsync($job.text)))
  $stream = $task.GetAwaiter().GetResult()
  $in = [System.IO.WindowsRuntimeStreamExtensions]::AsStreamForRead($stream)
  $out = [System.IO.File]::Create($job.wav)
  $in.CopyTo($out); $out.Close()
  $words = @()
  foreach ($track in $stream.TimedMetadataTracks) {
    if ($track.Id -ne "SpeechWord") { continue }
    foreach ($cue in $track.Cues) { $words += @{ text = $cue.Text; at = $cue.StartTime.TotalSeconds } }
  }
  [System.IO.File]::WriteAllText($job.words, (ConvertTo-Json @($words)), (New-Object System.Text.UTF8Encoding $false))
  Write-Output "$($job.wav)  $($words.Count) words  $($voice.DisplayName)"
}
