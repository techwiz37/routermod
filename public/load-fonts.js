/* Swap icon labels for the SVG sprite only after React finishes hydration. */
(function () {
  "use strict";
  var SVG_NS = "http://www.w3.org/2000/svg";
  var SPRITE = "/icons.svg#i-";
  var KNOWN = {"radio_button_unchecked":1,"account_balance":1,"account_balance_wallet":1,"account_circle":1,"account_tree":1,"add":1,"add_card":1,"add_circle":1,"add_comment":1,"add_link":1,"admin_panel_settings":1,"air":1,"all_inclusive":1,"alt_route":1,"alternate_email":1,"analytics":1,"anchor":1,"api":1,"apps":1,"arrow_back":1,"arrow_downward":1,"arrow_forward":1,"arrow_outward":1,"arrow_upward":1,"attach_file":1,"attach_money":1,"auto_awesome":1,"auto_mode":1,"automation":1,"autorenew":1,"bar_chart":1,"block":1,"blur_on":1,"bolt":1,"brush":1,"build":1,"business":1,"calendar_today":1,"campaign":1,"cancel":1,"change_history":1,"chat":1,"chat_bubble_outline":1,"check":1,"check_circle":1,"checklist":1,"chevron_left":1,"chevron_right":1,"close":1,"cloud":1,"cloud_download":1,"cloud_off":1,"cloud_queue":1,"cloud_upload":1,"code":1,"commit":1,"compress":1,"computer":1,"contact_support":1,"content_copy":1,"content_paste":1,"cookie":1,"create_new_folder":1,"dangerous":1,"dark_mode":1,"dashboard":1,"data_array":1,"data_object":1,"data_usage":1,"database":1,"dataset":1,"delete":1,"delete_sweep":1,"deployed_code":1,"description":1,"desktop_windows":1,"developer_board":1,"device_hub":1,"diamond":1,"dns":1,"done_all":1,"download":1,"draft":1,"drive_file_rename_outline":1,"edit":1,"edit_document":1,"edit_note":1,"error":1,"error_outline":1,"event":1,"event_available":1,"event_busy":1,"expand_less":1,"expand_more":1,"explicit":1,"extension":1,"face":1,"fact_check":1,"file_upload":1,"filter_alt":1,"filter_alt_off":1,"first_page":1,"flare":1,"flight":1,"flutter_dash":1,"folder":1,"folder_open":1,"format_list_bulleted":1,"forum":1,"gavel":1,"graphic_eq":1,"grid_view":1,"group":1,"group_work":1,"groups":1,"handyman":1,"health_and_safety":1,"heart_broken":1,"help":1,"help_outline":1,"history":1,"home":1,"hourglass_empty":1,"hourglass_top":1,"hub":1,"image":1,"image_search":1,"inbox":1,"info":1,"input":1,"integration_instructions":1,"key":1,"keyboard_arrow_down":1,"keyboard_arrow_up":1,"keyboard_double_arrow_down":1,"lan":1,"language":1,"last_page":1,"layers":1,"leaderboard":1,"lightbulb":1,"link":1,"link_off":1,"list_alt":1,"local_fire_department":1,"lock":1,"lock_clock":1,"lock_open":1,"lock_reset":1,"login":1,"logout":1,"magic_button":1,"mail":1,"manage_search":1,"memory":1,"menu":1,"menu_book":1,"mic":1,"model_training":1,"money_off":1,"monitor_heart":1,"monitoring":1,"mop":1,"movie":1,"music_note":1,"neurology":1,"note_add":1,"notes":1,"notifications":1,"offline_bolt":1,"open_in_browser":1,"open_in_full":1,"open_in_new":1,"order_play":1,"output":1,"pause":1,"pause_circle":1,"payments":1,"pending":1,"perm_media":1,"person":1,"phone_iphone":1,"photo_camera":1,"pie_chart":1,"play_arrow":1,"play_circle":1,"playlist_add":1,"pool":1,"power_off":1,"power_settings_new":1,"preview":1,"priority_high":1,"progress_activity":1,"psychology":1,"psychology_alt":1,"public":1,"qr_code_2":1,"qr_code_scanner":1,"query_stats":1,"receipt_long":1,"record_voice_over":1,"redeem":1,"refresh":1,"restart_alt":1,"restaurant":1,"restore":1,"robot_2":1,"rocket_launch":1,"route":1,"router":1,"rule":1,"save":1,"saved_search":1,"savings":1,"scatter_plot":1,"schedule":1,"school":1,"science":1,"search":1,"search_off":1,"security":1,"select_all":1,"sell":1,"send":1,"sensors":1,"settings":1,"share":1,"shield":1,"shield_lock":1,"shield_person":1,"shopping_cart":1,"short_text":1,"show_chart":1,"skip_next":1,"smart_button":1,"smart_toy":1,"south":1,"space_dashboard":1,"spatial_audio":1,"speaker":1,"speed":1,"sports_esports":1,"star":1,"stop":1,"stop_circle":1,"storage":1,"storefront":1,"support_agent":1,"surfing":1,"swap_horiz":1,"swipe_vertical":1,"sync":1,"sync_alt":1,"sync_disabled":1,"system_update":1,"table_chart":1,"tag":1,"terminal":1,"text_fields":1,"timer":1,"tips_and_updates":1,"toggle_off":1,"toggle_on":1,"token":1,"toll":1,"translate":1,"travel_explore":1,"trending_up":1,"tune":1,"upload":1,"upload_file":1,"verified":1,"verified_user":1,"view_list":1,"visibility":1,"visibility_off":1,"volunteer_activism":1,"vpn_key":1,"warning":1,"water_drop":1,"wifi":1,"wifi_tethering":1};
  var scheduled = false;
  var started = false;
  var startQueued = false;

  function textNodeOf(el) {
    for (var n = el.firstChild; n; n = n.nextSibling) {
      if (n.nodeType === 3) return n;
    }
    return null;
  }

  function swapOne(el) {
    var tn = textNodeOf(el);
    var name = tn ? tn.data.trim() : "";
    if (!name) return;                       // already swapped (text emptied)
    if (el.getAttribute("data-ms") === name) return; // unchanged
    if (!Object.prototype.hasOwnProperty.call(KNOWN, name)) {
      console.warn("[icons] unknown icon name:", name);
      el.setAttribute("data-ms", name);
      return;
    }
    tn.data = "";                            // keep the node itself (React-safe)
    var kids = Array.prototype.slice.call(el.childNodes);
    for (var i = 0; i < kids.length; i++) {
      if (kids[i] !== tn) el.removeChild(kids[i]);
    }
    var svg = document.createElementNS(SVG_NS, "svg");
    svg.setAttribute("aria-hidden", "true");
    svg.setAttribute("focusable", "false");
    var use = document.createElementNS(SVG_NS, "use");
    use.setAttribute("href", SPRITE + name);
    svg.appendChild(use);
    el.appendChild(svg);
    el.setAttribute("data-ms", name);
    el.classList.add("ms-ok");
  }

  function pass() {
    scheduled = false;
    var spans = document.querySelectorAll(".material-symbols-outlined");
    for (var i = 0; i < spans.length; i++) swapOne(spans[i]);
  }

  function schedule() {
    if (scheduled) return;
    scheduled = true;
    requestAnimationFrame(function () {
      setTimeout(pass, 0);
    });
  }

  var mo = new MutationObserver(function (muts) {
    for (var i = 0; i < muts.length; i++) {
      var m = muts[i];
      if (m.type === "characterData") {
        var p = m.target.parentNode;
        if (p && p.classList && p.classList.contains("material-symbols-outlined")) { schedule(); return; }
      } else if (m.type === "childList") {
        schedule(); return;
      }
    }
  });
  function start() {
    if (started) return;
    started = true;
    mo.observe(document.documentElement, { childList: true, subtree: true, characterData: true });
    pass();
    document.documentElement.classList.add("fonts-loaded");
  }

  function queueStart() {
    if (started || startQueued) return;
    startQueued = true;
    function waitForIdle() {
      window.setTimeout(function () {
        if (typeof window.requestIdleCallback === "function") {
          window.requestIdleCallback(start, { timeout: 2000 });
        } else {
          start();
        }
      }, 1200);
    }
    if (document.readyState === "complete") waitForIdle();
    else window.addEventListener("load", waitForIdle, { once: true });
  }

  window.addEventListener("routermod:hydrated", queueStart, { once: true });
  if (window.__routermodHydrated) queueStart();
})();
