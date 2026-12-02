(() => {
  // Keep the raw RGBA canvas at or below ~16 MiB. html-to-image may allocate
  // more than one intermediate surface, so relying on its 16,384px
  // per-dimension fallback is not enough to avoid renderer OOMs.
  const MAX_SCREENSHOT_DIMENSION = 4096;
  const MAX_SCREENSHOT_PIXELS = 4 * 1024 * 1024;
  let activeCapturePromise = null;

  function getLargestDimension(...values) {
    const validValues = values.filter(
      (value) => Number.isFinite(value) && value > 0,
    );
    return validValues.length > 0 ? Math.ceil(Math.max(...validValues)) : 1;
  }

  function getFullPageDimensions() {
    const root = document.documentElement;
    const body = document.body;

    return {
      width: getLargestDimension(
        root?.scrollWidth,
        root?.offsetWidth,
        root?.clientWidth,
        body?.scrollWidth,
        body?.offsetWidth,
        body?.clientWidth,
        window.innerWidth,
      ),
      height: getLargestDimension(
        root?.scrollHeight,
        root?.offsetHeight,
        root?.clientHeight,
        body?.scrollHeight,
        body?.offsetHeight,
        body?.clientHeight,
        window.innerHeight,
      ),
    };
  }

  function getViewportDimensions() {
    const root = document.documentElement;
    return {
      width: getLargestDimension(root?.clientWidth, window.innerWidth),
      height: getLargestDimension(root?.clientHeight, window.innerHeight),
    };
  }

  function fitsScreenshotBudget({ width, height }) {
    return (
      width <= MAX_SCREENSHOT_DIMENSION &&
      height <= MAX_SCREENSHOT_DIMENSION &&
      width * height <= MAX_SCREENSHOT_PIXELS
    );
  }

  function fitScreenshotToBudget({ width, height }) {
    const scale = Math.min(
      1,
      MAX_SCREENSHOT_DIMENSION / width,
      MAX_SCREENSHOT_DIMENSION / height,
      Math.sqrt(MAX_SCREENSHOT_PIXELS / (width * height)),
    );

    return {
      width: Math.max(1, Math.floor(width * scale)),
      height: Math.max(1, Math.floor(height * scale)),
    };
  }

  function getScreenshotDimensions() {
    const fullPage = getFullPageDimensions();
    if (fitsScreenshotBudget(fullPage)) {
      return { ...fullPage, fullPage, isViewport: false };
    }

    const viewport = getViewportDimensions();
    const boundedViewport = fitScreenshotToBudget(viewport);
    console.warn(
      `[dyad-screenshot] Full page ${fullPage.width}x${fullPage.height} exceeds the screenshot memory budget; capturing viewport ${boundedViewport.width}x${boundedViewport.height} instead.`,
    );
    return {
      ...boundedViewport,
      fullPage,
      isViewport: true,
      viewport,
    };
  }

  function getScrollOffset(primaryValue, fallbackValue) {
    const value = Number.isFinite(primaryValue) ? primaryValue : fallbackValue;
    return Number.isFinite(value) ? Math.max(0, value) : 0;
  }

  async function captureScreenshotOnce(extraOptions = {}) {
    try {
      // Use html-to-image if available
      if (typeof htmlToImage !== "undefined") {
        const dimensions = getScreenshotDimensions();
        const options = {
          width: dimensions.width,
          height: dimensions.height,
          // html-to-image otherwise multiplies the canvas by devicePixelRatio,
          // which can turn a bounded screenshot into a 4-9x memory spike.
          pixelRatio: 1,
          // One image that fails to load (a 404, a blocked host) otherwise rejects the whole capture with a bare
          // Event, so the project never gets a thumbnail. Draw a transparent pixel in its place instead.
          imagePlaceholder: "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7",
          ...extraOptions,
        };

        if (dimensions.isViewport) {
          const scrollX = getScrollOffset(window.scrollX, window.pageXOffset);
          const scrollY = getScrollOffset(window.scrollY, window.pageYOffset);
          const scale = Math.min(
            dimensions.width / dimensions.viewport.width,
            dimensions.height / dimensions.viewport.height,
          );

          // html-to-image always clones from the document origin. Offset the
          // clone to the current scroll position so the bounded fallback
          // captures what the user is actually viewing. Avoid a transform:
          // transforms establish a containing block for fixed descendants and
          // would shift fixed headers, floating buttons, and modals along with
          // the scrolled document content. CSS zoom keeps unusually large
          // viewports within the same pixel budget without changing that
          // fixed-position containing block.
          options.style = {
            position: "relative",
            left: `${-scrollX}px`,
            top: `${-scrollY}px`,
            zoom: `${scale}`,
            width: `${dimensions.fullPage.width}px`,
            height: `${dimensions.fullPage.height}px`,
          };
        }

        return await htmlToImage.toPng(document.body, options);
      }
      throw new Error("html-to-image library not found");
    } catch (error) {
      console.error("[dyad-screenshot] Failed to capture screenshot:", error);
      throw error;
    }
  }

  // A missing asset in a Vite app is not a 404: the SPA fallback answers with index.html, which html-to-image then
  // fails to decode as an image and the whole capture rejects. Find images that do not decode as images.
  function loadsAsImage(url) {
    return new Promise((resolve) => {
      const probe = new Image();
      const timer = setTimeout(() => resolve(false), 5000);
      probe.onload = () => { clearTimeout(timer); resolve(probe.naturalWidth > 0); };
      probe.onerror = () => { clearTimeout(timer); resolve(false); };
      probe.src = url;
    });
  }

  async function hideBrokenImages() {
    const restore = [];
    const urlPattern = /url\((['"]?)(.*?)\1\)/g;
    const checks = [];
    for (const img of Array.from(document.images)) {
      const src = img.currentSrc || img.src;
      if (!src) continue;
      checks.push(
        (img.complete && img.naturalWidth === 0 ? Promise.resolve(false) : loadsAsImage(src)).then((ok) => {
          if (ok) return;
          const previous = img.style.visibility;
          img.style.visibility = "hidden";
          img.setAttribute("data-dyad-screenshot-skip", "");
          restore.push(() => { img.style.visibility = previous; img.removeAttribute("data-dyad-screenshot-skip"); });
        }),
      );
    }
    for (const element of Array.from(document.querySelectorAll("body *"))) {
      const background = getComputedStyle(element).backgroundImage;
      if (!background || background === "none" || !background.includes("url(")) continue;
      const urls = Array.from(background.matchAll(urlPattern), (match) => match[2]).filter((url) => !url.startsWith("data:"));
      if (urls.length === 0) continue;
      checks.push(
        Promise.all(urls.map(loadsAsImage)).then((results) => {
          if (results.every(Boolean)) return;
          const previous = element.style.backgroundImage;
          element.style.backgroundImage = "none";
          restore.push(() => { element.style.backgroundImage = previous; });
        }),
      );
    }
    await Promise.all(checks);
    return () => restore.forEach((undo) => undo());
  }

  async function captureWithBrokenImagesHidden() {
    try {
      return await captureScreenshotOnce();
    } catch (firstError) {
      const restore = await hideBrokenImages();
      try {
        return await captureScreenshotOnce({
          filter: (node) => !(node instanceof Element && node.hasAttribute("data-dyad-screenshot-skip")),
        });
      } catch {
        throw firstError;
      } finally {
        restore();
      }
    }
  }

  async function captureScreenshot() {
    // HMR, a commit, and the annotator can request a screenshot at nearly the
    // same time. Reuse one bounded capture instead of allocating a canvas for
    // every request.
    if (activeCapturePromise) {
      return activeCapturePromise;
    }

    activeCapturePromise = captureWithBrokenImagesHidden();
    try {
      return await activeCapturePromise;
    } finally {
      activeCapturePromise = null;
    }
  }
  async function handleScreenshotRequest(requestId) {
    try {
      console.debug("[dyad-screenshot] Capturing screenshot...");

      const dataUrl = await captureScreenshot();

      console.debug("[dyad-screenshot] Screenshot captured successfully");

      // Send success response to parent
      window.parent.postMessage(
        {
          type: "dyad-screenshot-response",
          requestId,
          success: true,
          dataUrl: dataUrl,
        },
        "*",
      );
    } catch (error) {
      console.error("[dyad-screenshot] Screenshot capture failed:", error);

      // Send error response to parent
      window.parent.postMessage(
        {
          type: "dyad-screenshot-response",
          requestId,
          success: false,
          // html-to-image can reject with an Event (not an Error); keep the reason readable either way.
          error:
            error instanceof Error
              ? error.message
              : error && error.type
                ? `${error.type} while loading ${error.target?.src || error.target?.tagName || "a resource"}`
                : String(error),
        },
        "*",
      );
    }
  }

  window.addEventListener("message", (event) => {
    if (event.source !== window.parent) return;

    if (event.data.type === "dyad-take-screenshot") {
      handleScreenshotRequest(event.data.requestId);
    }
  });
})();
