function isAppUrl(value) {
  try {
    const url = new URL(value);
    return (
      url.protocol === "electrify:" &&
      url.hostname === "app" &&
      !url.port &&
      !url.username &&
      !url.password
    );
  } catch {
    return false;
  }
}

function trustedSender(event, window) {
  return (
    window &&
    !window.isDestroyed() &&
    event.sender === window.webContents &&
    event.senderFrame === window.webContents.mainFrame &&
    isAppUrl(event.senderFrame.url)
  );
}

module.exports = { isAppUrl, trustedSender };
