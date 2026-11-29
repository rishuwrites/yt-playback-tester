// Script Properties required: GH_TOKEN (fine-grained PAT, repo "Contents: read/write"),
// GH_OWNER, GH_REPO

function triggerWatch() {
  const props = PropertiesService.getScriptProperties();
  const url = `https://api.github.com/repos/${props.getProperty('GH_OWNER')}/${props.getProperty('GH_REPO')}/dispatches`;

  const payload = {
    event_type: 'watch-channel',
    client_payload: {
      channel_url: 'https://www.youtube.com/@YourChannelHandle',
      max_videos: '3',
      watch_seconds: '60'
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
