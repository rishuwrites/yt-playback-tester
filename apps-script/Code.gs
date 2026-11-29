function triggerWatch() {
  const props = PropertiesService.getScriptProperties();
  const url = `https://api.github.com/repos/${props.getProperty('GH_OWNER')}/${props.getProperty('GH_REPO')}/dispatches`;

  const channelUrl = props.getProperty('CHANNEL_URL');
  if (!channelUrl) {
    throw new Error('Add CHANNEL_URL in Project Settings → Script Properties');
  }

  const payload = {
    event_type: 'watch-channel',
    client_payload: {
      channel_url: channelUrl,
      max_videos: props.getProperty('MAX_VIDEOS') || '3',
      watch_seconds: props.getProperty('WATCH_SECONDS') || '60'
    }
  };

  const res = UrlFetchApp.fetch(url, {
    method: 'post',
    contentType: 'application/json',
    headers: {
      Authorization: 'Bearer ' + props.getProperty('GH_TOKEN'),
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28'
    },
    payload: JSON.stringify(payload),
    muteHttpExceptions: true
  });

  Logger.log(res.getResponseCode() + ' ' + res.getContentText());
  // 204 = success
}
