/*
 * Article extras, loaded on posts only:
 *  - a table of contents that follows the scroll (side column on wide screens,
 *    a bar at the top on small ones)
 *  - the site name next to each entry in the references
 */
(function () {
  "use strict";

  var MIN_HEADINGS = 4;
  var REFERENCES = "#references, #useful-links";

  function headingsOf(content) {
    return Array.prototype.filter.call(content.children, function (el) {
      return /^H[1-3]$/.test(el.tagName) && !/^table of contents$/i.test(el.textContent.trim());
    });
  }

  function buildToc(content) {
    var headings = headingsOf(content);
    if (headings.length < MIN_HEADINGS) return;

    var top = Math.min.apply(null, headings.map(function (h) { return +h.tagName[1]; }));

    var nav = document.createElement("nav");
    nav.className = "toc";
    nav.setAttribute("aria-label", "Table of contents");

    var toggle = document.createElement("button");
    toggle.type = "button";
    toggle.className = "toc-toggle";
    toggle.setAttribute("aria-expanded", "false");
    toggle.setAttribute("aria-controls", "toc-list");

    var label = document.createElement("span");
    label.className = "toc-label";
    label.textContent = "Contents";
    var current = document.createElement("span");
    current.className = "toc-current";
    toggle.append(label, current);

    var list = document.createElement("ol");
    list.id = "toc-list";
    list.className = "toc-list";

    var links = headings.map(function (heading, i) {
      if (!heading.id) heading.id = "section-" + (i + 1);
      var item = document.createElement("li");
      if (+heading.tagName[1] > top) item.className = "toc-sub";
      var link = document.createElement("a");
      link.href = "#" + encodeURIComponent(heading.id);
      link.textContent = heading.textContent.trim();
      item.appendChild(link);
      list.appendChild(item);
      return link;
    });

    nav.append(toggle, list);
    document.body.appendChild(nav);

    function setOpen(open) {
      nav.classList.toggle("is-open", open);
      toggle.setAttribute("aria-expanded", String(open));
    }

    toggle.addEventListener("click", function () {
      setOpen(!nav.classList.contains("is-open"));
    });
    list.addEventListener("click", function (event) {
      if (event.target.closest("a")) setOpen(false);
    });
    document.addEventListener("click", function (event) {
      if (!nav.contains(event.target)) setOpen(false);
    });
    document.addEventListener("keydown", function (event) {
      if (event.key === "Escape" && nav.classList.contains("is-open")) {
        setOpen(false);
        toggle.focus();
      }
    });

    var active = -1;
    var queued = false;

    function update() {
      queued = false;
      var visible = content.getBoundingClientRect().top < 0;
      nav.classList.toggle("is-visible", visible);
      if (!visible) setOpen(false);

      var line = Math.min(160, window.innerHeight * 0.25);
      var next = -1;
      headings.forEach(function (heading, i) {
        if (heading.getBoundingClientRect().top <= line) next = i;
      });
      var page = document.documentElement;
      if (visible && window.innerHeight + window.scrollY >= page.scrollHeight - 2) {
        next = headings.length - 1;
      }
      if (next === active) return;

      if (links[active]) links[active].removeAttribute("aria-current");
      active = next;
      var link = links[active];
      current.textContent = link ? link.textContent : "";
      if (!link) return;
      link.setAttribute("aria-current", "true");

      // Keep the current entry in view when the list itself scrolls.
      var offset = link.getBoundingClientRect().top - list.getBoundingClientRect().top;
      if (offset < 0 || offset > list.clientHeight - link.offsetHeight) {
        list.scrollTop += offset - list.clientHeight / 2;
      }
    }

    function queue() {
      if (queued) return;
      queued = true;
      requestAnimationFrame(update);
    }

    window.addEventListener("scroll", queue, { passive: true });
    window.addEventListener("resize", queue);
    window.addEventListener("load", queue);
    update();
  }

  function nameSources(content) {
    var heading = content.querySelector(REFERENCES);
    if (!heading) return;
    for (var el = heading.nextElementSibling; el; el = el.nextElementSibling) {
      if (/^H[1-6]$/.test(el.tagName)) break;
      if (el.tagName !== "UL" && el.tagName !== "OL") continue;
      el.querySelectorAll("li").forEach(function (item) {
        var link = item.querySelector("a[href^='http']");
        if (!link) return;
        var source = document.createElement("span");
        source.className = "ref-source";
        source.textContent = link.hostname.replace(/^www\./, "");
        item.appendChild(source);
      });
    }
  }

  var content = document.querySelector(".post-content");
  if (!content) return;
  nameSources(content);
  buildToc(content);
})();
