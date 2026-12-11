// La section « Prototype de démonstration » n'apparaît qu'en mode démo.
fetch('/api/mode')
  .then((reponse) => reponse.json())
  .then((mode) => {
    if (mode.demo) document.querySelector('#section-demo').classList.remove('cache');
  })
  .catch(() => {});
