// Standalone offline integration: NODE_PATH=<Playwright node_modules> node tests/mediaBrowser.mjs
// Requires Chrome, FFmpeg and the project's existing React/TypeScript/Sharp packages.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import ts from "typescript";
import sharp from "sharp";
import { compressVideo } from "../src/lib/videoCompress.ts";
import { generateVideoThumbnail } from "../src/lib/videoThumbnail.ts";
import { registerHooks } from "node:module";
registerHooks({ resolve(id, ctx, next) {
    if (id.startsWith("@/lib/")) return next(new URL(`../src/${id.slice(2)}.ts`,import.meta.url).href,ctx);
    return next(id,ctx);
}});
const { resolveMediaRange } = await import("../src/lib/mediaDelivery.ts");
import { mediaUrl } from "../src/lib/mediaVariants.ts";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright");
const source = execFileSync("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", "testsrc2=size=1280x720:rate=20",
    "-t", "6", "-threads", "2", "-c:v", "libx264", "-preset", "ultrafast", "-movflags", "frag_keyframe+empty_moov", "-f", "mp4", "pipe:1"], {maxBuffer: 20*1024*1024});
const video = await compressVideo(source, "video/mp4");
assert.ok(video.data, video.error);
assert.ok(video.mobileData?.length < video.data.length, "smaller mobile encode");
const poster = await generateVideoThumbnail(source, "video/mp4");
assert.ok(poster?.data.length);
const photo = sharp(poster.data);
const small = await photo.clone().resize(384).webp().toBuffer();
const large = await photo.clone().resize(960).webp().toBuffer();
const prefix = "gallery/e/12345678-1234-1234-1234-";
const urls = Array.from({length: 60}, (_,i) => mediaUrl(`${prefix}${String(i).padStart(12,"0")}-r1-1920x1080.jpg`));
const src = mediaUrl(`${prefix}000000000000-v1.mp4`);
const requests = [];
const server = createServer((req,res) => {
    const path = req.url;
    requests.push(path);
    if (path === "/") return res.writeHead(200,{"Content-Type":"text/html"}).end(`<!DOCTYPE html><style>
        body{margin:0}video,button,img{display:block;width:100%;height:auto}button{position:relative;aspect-ratio:16/9}
        #grid{display:grid;grid-template-columns:repeat(2,1fr)}@media(min-width:900px){#grid{grid-template-columns:repeat(3,1fr)}}
        </style><main></main>`);
    if (path === "/cc.vtt") return res.writeHead(200,{"Content-Type":"text/vtt"}).end("WEBVTT\n\n00:00.000 --> 00:05.000\nFixture\n");
    if (path === "/poster.jpg") return res.writeHead(200,{"Content-Type":"image/jpeg"}).end(poster.data);
    if (path.endsWith(".webp")) return res.writeHead(200,{"Content-Type":"image/webp"}).end(path.endsWith("384.webp") ? small : large);
    if (path.endsWith(".mp4")) {
        const bytes = path.endsWith("360.mp4") ? video.mobileData : video.data;
        const range = req.headers.range && resolveMediaRange(req.headers.range,bytes.length);
        const headers = {"Content-Type":"video/mp4", "Accept-Ranges":"bytes", "Content-Length":range ? range.length : bytes.length};
        if (range) {
            headers["Content-Range"] = range.response;
            const start = Number(range.request.split("=")[1].split("-")[0]);
            return res.writeHead(206,headers).end(bytes.subarray(start,start+range.length));
        }
        return res.writeHead(200,headers).end(bytes);
    }
    res.writeHead(404).end();
});

// Load the real client components, with no Next dev server, config, credentials or SDKs.
const modules = {};
for (const [id,pkg,file] of [["react","react","react"],["react/jsx-runtime","react","react-jsx-runtime"],
    ["react-dom","react-dom","react-dom"],["react-dom/client","react-dom","react-dom-client"],["scheduler","scheduler","scheduler"]]) {
    modules[id] = readFileSync(join(dirname(require.resolve(pkg)),"cjs",file+".production.js"),"utf8");
}
for (const p of ["lib/mediaVariants.ts", "components/gallery/GalleryPhoto.tsx", "components/gallery/GalleryVideo.tsx"]) {
    modules["@/"+p.split(".")[0]] = ts.transpileModule(readFileSync(new URL("../src/"+p,import.meta.url),"utf8"), {
        fileName:p, compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX},
    }).outputText;
}
const browser = await chromium.launch({channel:"chrome",headless:true});
try {
    await new Promise(resolve => server.listen(0,"127.0.0.1",resolve));
    for (const width of [375, 1280]) {
        requests.length = 0;
        const page = await browser.newPage({viewport:{width,height:700}});
        page.on("pageerror", e=>console.error(e.message));
        const client = await page.context().newCDPSession(page);
        await client.send("Network.enable");
        await client.send("Network.emulateNetworkConditions", {offline:false,latency:150,downloadThroughput:187500,uploadThroughput:93750});
        await client.send("Emulation.setCPUThrottlingRate",{rate:4});
        await page.goto(`http://127.0.0.1:${server.address().port}/`);
        await page.evaluate(({modules,src,urls}) => {
            const cache = {};
            function load(id) {
                if (!cache[id]) {
                    const mod = cache[id] = {exports:{}};
                    new Function("require","module","exports",modules[id])(load,mod,mod.exports);
                }
                return cache[id].exports;
            }
            const h = load("react").createElement;
            const Photo = load("@/components/gallery/GalleryPhoto").default;
            const Video = load("@/components/gallery/GalleryVideo").default;
            const root = window.fixture = load("react-dom/client").createRoot(document.querySelector("main"));
            root.render(h("article",null,
                h(Photo,{src:urls[0],alt:"Event banner",sizes:"100vw",priority:true}),
                h(Video,{src,poster:"/poster.jpg",alt:"Talk",captions:[{src:"/cc.vtt",label:"English",srcLang:"en"}]}),
                h("section",{id:"grid"}, urls.slice(1).map((url,i)=>h(Photo,{key:url,src:url,alt:"Photo "+i,sizes:"(min-width:900px) 33vw, 50vw"})))));
        },{modules,src,urls});
        await page.getByRole("img",{name:"Photo 0",exact:true}).evaluate(el=>el.decode());
        const initial = requests.filter(p=>p.endsWith(".webp")).length;
        assert.ok(initial > 0 && initial < urls.length);
        assert.ok(!requests.some(p=>p.endsWith(".mp4") || p.endsWith("1080.jpg")));
        assert.equal(await page.locator("video").count(),0);
        const card = await page.getByRole("img",{name:"Photo 0",exact:true}).evaluate(el=>el.currentSrc);
        assert.ok(card.endsWith(width === 375 ? "384.webp" : "960.webp"));
        await page.getByRole("button",{name:"Play Talk"}).click();
        await page.waitForFunction(()=>document.querySelector("video")?.currentTime > 0.05);
        const playback = await page.locator("video").evaluate(v=>{
            window.retained=v;
            v.currentTime=2;
            return [v.videoWidth,v.videoHeight,v.controls,v.textTracks.length];
        });
        assert.deepEqual(playback,width===375 ? [640,360,true,1] : [1280,720,true,1]);
        await page.waitForFunction(()=>window.retained.currentTime>2 && !window.retained.seeking);
        await page.evaluate(()=>scrollTo(0,document.body.scrollHeight));
        await page.waitForFunction(()=>window.retained.paused && !window.retained.ended);
        await page.evaluate(()=>window.fixture.unmount());
        // Chrome can retain currentSrc as the last URL even after it emptied the decoder.
        await page.waitForFunction(()=>!window.retained.hasAttribute("src") && window.retained.readyState === HTMLMediaElement.HAVE_NOTHING && window.retained.networkState === HTMLMediaElement.NETWORK_EMPTY);
        console.log({width,initial,playback,posterBytes:poster.data.length,thumbBytes:small.length,videoBytes:video.data.length,mobileBytes:video.mobileData.length});
        await page.close();
    }
} finally {
    await browser.close();
    server.closeAllConnections();
    server.close();
}
