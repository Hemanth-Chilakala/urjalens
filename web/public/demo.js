// Chapter links jump inside the player. Without this file they still open the film at the right second.
const film = document.querySelector("video");
document.querySelectorAll("[data-t]").forEach((link) =>
  link.addEventListener("click", (event) => {
    event.preventDefault();
    film.currentTime = Number(link.dataset.t);
    film.play();
    film.scrollIntoView({ block: "nearest" });
  }),
);
