"""Exercise Document Editor on an isolated loopback WebOS development instance."""

import argparse, contextlib, os, json, time, tempfile, subprocess, signal, hashlib, secrets
from pathlib import Path
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright, expect


@contextlib.contextmanager
def authority(config):
    with tempfile.TemporaryDirectory() as tmp:
        state = Path(tmp) / "scratch"
        env = {
            "PATH": os.environ["PATH"],
            "HOME": tmp,
            "TMPDIR": tmp,
            "PYTHONDONTWRITEBYTECODE": "1",
            "PYTHONPATH": os.pathsep.join(
                str(d.resolve()) for d in config.backend_source
            ),
        }
        cmd = [
            str(config.backend_python.absolute()),
            "-B",
            "-u",
            str(config.backend_script.resolve()),
            "--private-root",
            str(state),
            "--public-root",
            str(config.viewer.resolve()),
            "--port",
            "0",
        ]
        with open(config.output / "development.log", "w") as log:
            proc = subprocess.Popen(
                cmd, env=env, stdout=subprocess.PIPE, stderr=log, start_new_session=True
            )
            try:
                cfg = json.loads(proc.stdout.readline())
                assert cfg["scope"] == "development-only" and cfg["origin"].startswith(
                    "http://127.0.0.1:"
                )
                yield cfg["origin"]
            finally:
                if proc.poll() is None:
                    os.killpg(proc.pid, signal.SIGTERM)
                proc.wait(timeout=12)
    assert not state.exists()


def run(browser, origin, mode, width, identity, out, viewer):
    mobile = width < 900
    directory = Path(out) / (mode + "-" + str(width) + "-" + identity)
    directory.mkdir(parents=True, exist_ok=True)
    viewport = {"width": width, "height": 844 if mobile else 810}
    ctx = browser.new_context(
        viewport=viewport,
        has_touch=mobile,
        is_mobile=mobile,
        service_workers="block",
        accept_downloads=True,
    )
    p = ctx.new_page()
    p.set_default_timeout(16000)
    result = dict(
        passed=False,
        browser=browser.version,
        identity=identity,
        viewport=viewport,
        checks=[],
        errors=[],
        failed=[],
        denied=[],
        assets=[],
    )

    def route(r):
        if not r.request.url.startswith(origin + "/"):
            result["denied"].append(urlsplit(r.request.url).hostname)
            return r.abort()
        return r.continue_()

    def response(r):
        key = urlsplit(r.url).path
        if r.status >= 400:
            special = ""
            if key == "/gateway/use":
                post = r.request.post_data_json
                if post.get("path") == "WebOS Settings.json":
                    special = "initial settings"
                elif post.get("path") in ["Daily notes.pdf", "Daily notes.codidoc"]:
                    special = "new file"
            result["failed"].append([r.status, key, special])
        if key.endswith((".mjs", ".css", ".js", ".ttf")):
            result["assets"].append(key)

    ctx.route("**/*", route)
    p.on("response", response)
    p.on("pageerror", lambda e: result["errors"].append(str(e)[:130]))
    p.on(
        "console",
        lambda m: (
            result.setdefault("console", []).append(m.text[:155])
            if m.type == "error"
            else None
        ),
    )

    def shot(name):
        p.screenshot(path=directory / (name + ".png"))

    def check(value, msg):
        assert value, msg
        result["checks"].append(msg)

    def btn(w, n):
        return w.get_by_role("button", name=n, exact=True)

    def hit(target):
        if mobile:
            target.tap()
        else:
            target.click()

    def launch(app):
        path = {
            "files": ["System Tools", "Files"],
            "document-editor": ["Office", "Document Editor (Tiptap)"],
        }[app]
        hit(p.locator(".panel .app-menu-button").first)
        for depth, name in enumerate(path):
            item = p.get_by_role("menuitem", name=name, exact=True)
            if mobile:
                hit(item)
            else:
                item.focus()
                item.press("Enter")
        p.wait_for_function(
            'id=>desktopLab.surfaces.get("Desktop").windows.some(w=>w.app===id)',
            arg=app,
        )
        wid = p.evaluate(
            "id=>desktopLab.surfaces.get('Desktop').windows.find(w=>w.app===id).id", app
        )
        w = p.locator(f'.window[data-window="{wid}"]')
        if app == "files":
            btn(w, "Upload").wait_for()
        else:
            w.locator(".tiptap").wait_for()
        return w

    def close(w):
        hit(w.locator(':scope > .window-caption .window-controls [aria-label="Close"]'))
        w.wait_for(state="detached")

    def cmd(name, args=None):
        return p.evaluate(
            """async([command,args])=>{
   const windowId=window.codiDesktopCommands?.list().find(x=>x.appId==='document-editor'&&x.id===command)?.windowId;
   if(!windowId)return {error:'unavailable'};
   try{return await codiDesktopCommands.execute({windowId,command,args})}catch(e){return {error:e.message}}
  }""",
            [name, args or {}],
        )

    def measure(w):
        return w.evaluate("""w=>{
  const info=s=>{const e=w.querySelector(s),r=e.getBoundingClientRect();return {width:r.width,height:r.height,x:r.left,y:r.top,scroll:e.scrollWidth}};
  return {parent:info('.document-editor-content'),toolbar:info('.document-toolbar'),bar:info('.document-filebar'),surface:info('.document-surface'),field:info('.tiptap')};
 }""")

    try:
        p.goto(origin + "/")
        p.locator(".panel .app-menu-button").first.wait_for(timeout=24000)
        if identity == "account":
            username = "demo" + secrets.token_hex(4)
            password = secrets.token_hex(12)
            hit(p.locator(".panel .account").first)
            hit(btn(p, "Register"))
            form = p.locator("form.account-form")
            for field, value in [
                ("username", username),
                ("password", password),
                ("confirmation", password),
            ]:
                form.locator("input[name=" + field + "]").fill(value)
            hit(btn(form, "Register"))
            expect(p.locator(".panel .account").first).to_contain_text(
                username, timeout=18000
            )
        renderer = p.evaluate(
            """()=>{const gl=document.createElement('canvas').getContext('webgl2');return gl?.getParameter(gl.getExtension('WEBGL_debug_renderer_info').UNMASKED_RENDERER_WEBGL)}"""
        )
        result["renderer"] = renderer
        software = any(
            name in renderer.lower()
            for name in [
                "swiftshader",
                "llvmpipe",
                "softpipe",
                "software rasterizer",
                "warp",
            ]
        )
        check(software == (mode == "software"), "Renderer verified")
        start = time.monotonic()
        content = "Field notes\r\n\r\nLast line & <b>literal</b>\r\n".encode()
        original = json.dumps(
            {
                "format": "codi-document/1",
                "document": {
                    "type": "doc",
                    "content": [
                        {
                            "type": "paragraph",
                            "content": [{"type": "text", "text": "Existing report"}],
                        }
                    ],
                },
            }
        ).encode()
        files = launch("files")

        def upload(name, data):
            with p.expect_file_chooser() as chooser:
                hit(btn(files, "Upload"))
            chooser.value.set_files(
                dict(name=name, mimeType="application/octet-stream", buffer=data)
            )
            expect(files.get_by_text(name, exact=True).first).to_be_visible(
                timeout=12000
            )

        for name, data in [
            ("Orchard.txt", content),
            ("Orchard.codidoc", original),
            ("Invalid.txt", b"\xff\xfe\0"),
        ]:
            upload(name, data)
        shot("files")
        close(files)
        result["prepareSeconds"] = round(time.monotonic() - start, 2)
        start = time.monotonic()
        w = launch("document-editor")
        result["initial"] = measure(w)
        check(not p.get_by_role("dialog").count(), "No launch dialog")
        result["commands"] = p.evaluate(
            "()=>window.codiDesktopCommands?.list()?.filter(x=>x.appId==='document-editor')?.map(x=>x.id)||[]"
        )
        editor = w.locator(".tiptap")
        name_field = w.get_by_label("Document file path")

        def status(text):
            expect(w.locator(".document-editor-content .app-status")).to_contain_text(
                text, timeout=15000
            )

        def choose(name):
            picker = p.get_by_role("dialog", name="Choose from My files")
            hit(btn(picker, "Choose file " + name))
            picker.wait_for(state="hidden")

        def save():
            hit(btn(w, "Save"))
            status("Saved in this tab" if identity == "guest" else "Saved")

        expect(w.locator(".document-file-label")).to_contain_text(
            "This tab only" if identity == "guest" else "My files"
        )
        shot("new")
        check(
            result["initial"]["toolbar"]["scroll"]
            <= result["initial"]["toolbar"]["width"] + 1,
            "Formatting tools fit the window",
        )
        expect(btn(w, "Undo")).to_be_disabled()
        if mobile:
            check(
                w.locator(".document-toolbar button:visible").evaluate_all(
                    "els=>els.every(e=>e.offsetWidth>=44&&e.offsetHeight>=44)"
                ),
                "Visible formatting controls keep touch targets",
            )
            hit(btn(w, "More formatting tools"))
            expect(btn(w, "Add row")).to_be_disabled()
            shot("tools")
            hit(btn(w, "More formatting tools"))
        hit(btn(w, "Open from My files"))
        choose("Orchard.txt")
        status("Text imported")
        check(
            name_field.input_value() == "/Orchard.codidoc",
            "Imported report gets its own filename",
        )
        check(
            editor.locator("p").all_text_contents()
            == ["Field notes", "", "Last line & <b>literal</b>", ""],
            "CRLF, blank lines and literal markup preserved",
        )
        expect(btn(w, "Undo")).to_be_disabled()
        shot("import")
        result["secondsToImport"] = round(time.monotonic() - start, 2)
        hit(editor.locator("p").first)
        expect(editor).to_be_focused()
        p.wait_for_function(
            "()=>document.querySelector('.tiptap p')?.contains(getSelection().anchorNode)"
        )
        # A touch focus can settle the caret on the next paint, after keydown.
        p.evaluate(
            "new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))"
        )
        p.keyboard.press("Control+Home")
        p.wait_for_function(
            "()=>getSelection().isCollapsed&&getSelection().anchorOffset===0"
        )
        p.keyboard.press("Shift+End")
        p.wait_for_function("()=>String(getSelection())==='Field notes'")
        hit(btn(w, "Bold"))
        expect(editor.locator("strong")).to_have_text("Field notes")
        hit(btn(w, "Undo"))
        expect(editor.locator("strong")).to_have_count(0)
        hit(btn(w, "Redo"))
        expect(editor.locator("strong")).to_have_text("Field notes")
        hit(editor.locator("p").last)
        expect(editor).to_be_focused()
        p.wait_for_function(
            "()=>document.querySelector('.tiptap p:last-child')?.contains(getSelection().anchorNode)"
        )
        p.evaluate(
            "new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))"
        )
        p.keyboard.insert_text("Updated by reader")
        status("Unsaved changes")
        check(
            "Updated by reader" in editor.inner_text(),
            "User edited and applied reversible formatting",
        )
        if identity == "account":
            snapshot = cmd("inspect")
            check(
                snapshot["dirty"] and "Updated by reader" in snapshot["text"],
                "Registry sees imported edits",
            )

            def append(rev):
                return cmd(
                    "append-paragraph", dict(revision=rev, text="Reviewed by agent")
                )

            check(
                "error" in append(snapshot["revision"]), "Agent refuses focused editing"
            )
            hit(name_field)
            agent = append(snapshot["revision"])
            check(
                agent.get("dirty") and agent["revision"] > snapshot["revision"],
                "Agent appends with current revision",
            )
            check(
                "error" in append(snapshot["revision"]), "Stale agent revision rejected"
            )
            expect(editor).to_contain_text("Reviewed by agent")
        else:
            check(not result["commands"], "Guest has no signed-in editing commands")
        shot("edit")
        hit(btn(w, "Open from My files"))
        hit(btn(p, "Keep editing"))
        expect(editor).to_contain_text("Updated by reader")
        hit(btn(w, "Open from My files"))
        hit(btn(p, "Discard changes"))
        choose("Invalid.txt")
        status("UTF-8")
        check(
            name_field.input_value() == "/Orchard.codidoc"
            and "Updated by reader" in editor.inner_text(),
            "Rejected invalid UTF-8 retains current document",
        )
        shot("invalid")
        hit(btn(w, "Save"))
        hit(btn(p.get_by_role("dialog", name="Replace document"), "Cancel"))
        status("Save cancelled")
        check(
            "Updated by reader" in editor.inner_text(),
            "Overwrite cancellation keeps edits",
        )
        hit(btn(w, "Choose save folder"))
        folder = p.get_by_role("dialog", name="Choose folder in My files")
        hit(btn(folder, "Use this folder"))
        folder.wait_for(state="hidden")
        name_field.fill("Daily notes")
        save()
        expect(name_field).to_have_value("/Daily notes.codidoc")
        shot("saved")
        hit(btn(w, "Preview PDF"))
        preview = p.locator(".window").filter(has=p.locator(".pdf-viewer-content"))
        expect(preview.locator(".pdf-text-layer")).to_contain_text(
            "Updated by reader", timeout=22000
        )
        expect(btn(preview, "Reload")).to_be_disabled()
        check(
            preview.locator("canvas").count() == 1,
            "PDF Viewer rendered a preview with the edited text",
        )
        shot("preview")
        close(preview)
        expect(w).to_be_visible()
        result["previewReturn"] = "automatic"
        caption = w.locator(":scope > .window-caption .caption-text")
        expect(caption).to_contain_text("Daily notes.codidoc")
        expect(w).to_have_accessible_name(caption.inner_text())
        expect(editor).to_contain_text("Updated by reader")
        hit(btn(w, "Export PDF"))
        status("PDF saved")
        shot("export")
        close(w)
        w = launch("document-editor")
        hit(btn(w, "Open from My files"))
        choose("Daily notes.codidoc")
        status("Ready.")
        editor = w.locator(".tiptap")
        expect(editor).to_contain_text("Updated by reader")
        expect(editor.locator("strong")).to_have_text("Field notes")
        expect(btn(w, "Undo")).to_be_disabled()
        if identity == "account":
            state = cmd("inspect")
            check(
                not state["dirty"] and state["text"].count("Reviewed by agent") == 1,
                "Saved rich report and agent paragraph reopen together",
            )
        shot("reopened")
        hit(btn(w, "Open from My files"))
        choose("Orchard.codidoc")
        status("Ready.")
        expect(editor).to_have_text("Existing report")
        close(w)
        if identity == "account":
            # Verify the server copy with a fresh cookie jar and browser storage.
            ctx.close()
            ctx = browser.new_context(
                viewport=viewport,
                has_touch=mobile,
                is_mobile=mobile,
                service_workers="block",
                accept_downloads=True,
            )
            p = ctx.new_page()
            p.set_default_timeout(12000)
            ctx.route("**/*", route)
            p.on("response", response)
            p.on("pageerror", lambda e: result["errors"].append(str(e)[:130]))
            p.on(
                "console",
                lambda m: (
                    result.setdefault("console", []).append(m.text[:155])
                    if m.type == "error"
                    else None
                ),
            )
            p.goto(origin + "/")
            p.locator(".panel .app-menu-button").first.wait_for(timeout=24000)
            hit(p.locator(".panel .account").first)
            hit(btn(p, "Sign in"))
            form = p.locator("form.account-form")
            for field, value in [("username", username), ("password", password)]:
                form.locator("input[name=" + field + "]").fill(value)
            hit(btn(form, "Sign in"))
            expect(p.locator(".panel .account").first).to_contain_text(
                username, timeout=18000
            )
            w = launch("document-editor")
            hit(btn(w, "Open from My files"))
            choose("Daily notes.codidoc")
            status("Ready.")
            check(
                "Reviewed by agent" in cmd("inspect")["text"],
                "Account report survived fresh browser sign-in",
            )
            shot("fresh")
            close(w)
        files = launch("files")

        def download(name):
            item = files.get_by_text(name, exact=True).first
            expect(item).to_be_visible(timeout=16000)
            hit(item)
            with p.expect_download(timeout=12000) as download:
                hit(btn(files, "Download"))
            dl = download.value
            data = dl.path().read_bytes()
            dl.delete()
            return data

        check(
            download("Orchard.txt") == content
            and download("Orchard.codidoc") == original,
            "Source and existing report remain byte-identical",
        )
        report = json.loads(download("Daily notes.codidoc"))
        check(
            report["format"] == "codi-document/1"
            and "Updated by reader" in str(report),
            "Downloaded report contains edits",
        )
        pdf = download("Daily notes.pdf")
        check(
            pdf.startswith(b"%PDF-") and b"%%EOF" in pdf[-64:],
            "Exported PDF has valid file boundaries",
        )
        (directory / "report.pdf").write_bytes(pdf)
        shot("results")
        check(
            all(
                code == 404 and path == "/gateway/use" and kind == "initial settings"
                for code, path, kind in result["failed"]
            ),
            "No unexpected HTTP failures",
        )
        check(
            not result["errors"] and not result["denied"],
            "No page errors or nonlocal requests",
        )
        resources = {}
        for key in sorted(set(result["assets"])):
            path = (viewer / key.lstrip("/")).resolve()
            assert path.is_relative_to(viewer.resolve())
            if path.is_file():
                resources[key] = hashlib.sha256(path.read_bytes()).hexdigest()
        result["resourceHashes"] = resources
        result["passed"] = True
    except Exception:
        result["failureSelection"] = p.evaluate(
            "()=>({length:String(getSelection()).length,anchor:getSelection().anchorOffset,focus:getSelection().focusOffset})"
        )
        shot("failure")
        raise
    finally:
        ctx.close()
        (directory / "report.json").write_text(json.dumps(result, indent=2) + "\n")
        print(
            mode,
            width,
            identity,
            result["passed"],
            len(result["checks"]),
            result["errors"],
            result["failed"][-4:],
            result["denied"],
            flush=True,
        )


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--viewer", type=Path, required=True)
    parser.add_argument("--backend-script", type=Path, required=True)
    parser.add_argument("--backend-python", type=Path, required=True)
    parser.add_argument("--backend-source", type=Path, action="append", default=[])
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--renderer", choices=["gpu", "software"], required=True)
    parser.add_argument("--widths", type=int, nargs="+", default=[390, 1366])
    config = parser.parse_args()
    mode = config.renderer
    config.output.mkdir(parents=True, exist_ok=True)
    if config.output.resolve().is_relative_to(config.viewer.resolve()):
        parser.error("Choose a private output path outside the viewer.")

    flags = (
        ["--enable-gpu", "--ignore-gpu-blocklist", "--use-gl=angle", "--use-angle=gl"]
        if mode == "gpu"
        else [
            "--use-gl=angle",
            "--use-angle=swiftshader",
            "--enable-unsafe-swiftshader",
        ]
    )
    with authority(config) as origin, sync_playwright() as pw:
        b = pw.chromium.launch(
            channel="chromium",
            args=flags
            + ["--disable-background-networking", "--disable-component-update"],
        )
        try:
            for width in config.widths:
                for identity in ["guest", "account"]:
                    run(b, origin, mode, width, identity, config.output, config.viewer)
        finally:
            b.close()
