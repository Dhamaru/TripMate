// Shows the release named in latest.json, the same file the Windows app updates from.
fetch("/download/latest.json", { cache: "no-store" })
  .then((res) => res.json())
  .then(({ version, pub_date, notes, android }) => {
    const get = (id) => document.getElementById(id);
    get("version").textContent = `Version ${version}`;
    if (android.version !== version)
      get("version").textContent += ` for Windows, ${android.version} for Android`;
    get("date").dateTime = pub_date;
    get("date").textContent = new Date(pub_date).toLocaleDateString("en-GB", {
      day: "numeric",
      month: "long",
      year: "numeric",
    });
    for (const line of notes.split("\n")) {
      get("changes").appendChild(document.createElement("li")).textContent = line;
    }
    get("release").hidden = false;
  })
  .catch(() => {}); // the download buttons work without it
