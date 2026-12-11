// Put this on a branded object (a billboard, a cosmetic, a UI banner) and set its placement key.
// It sends one impression when the object first shows on screen and one viewable impression once
// at least half of it has stayed on screen for a second, each session. Call Interact() or Click()
// from your own code or a UnityEvent (Button.onClick, a trigger) when the player uses it.
//
// On screen = the object's renderer bounds (or a UI element's rect) projected through the camera,
// clipped to the screen. Set "Check Occlusion" to also require a clear line of sight to its centre.
using UnityEngine;

[AddComponentMenu("Mela Scale/Mela Placement")]
public class MelaPlacement : MonoBehaviour
{
    [Tooltip("The key from the game's Placements tab in Mela Scale")]
    public string placementKey = "";
    [Tooltip("Camera that sees it. Empty = Camera.main. Ignored for Screen Space - Overlay UI.")]
    public Camera targetCamera;
    [Range(0.01f, 1f)] public float viewableShare = 0.5f;
    public float viewableSeconds = 1f;
    [Tooltip("Ignore it when it covers less than this share of the screen (too far away to read)")]
    [Range(0f, 0.05f)] public float minScreenShare = 0.0025f;
    public bool checkOcclusion;

    int _session = -1;
    bool _impressed, _viewed;
    float _inViewSince = -1f;
    Renderer[] _renderers;
    RectTransform _rect;
    Canvas _canvas;
    readonly Vector3[] _corners = new Vector3[8];

    void Awake()
    {
        _rect = GetComponent<RectTransform>();
        if (_rect != null) _canvas = GetComponentInParent<Canvas>();
        _renderers = GetComponentsInChildren<Renderer>();
    }

    void Update()
    {
        if (!MelaScale.IsInitialized || string.IsNullOrEmpty(placementKey)) return;
        var share = VisibleShare();
        if (_session != MelaScale.SessionNumber || (share > 0f && MelaScale.SessionId == null))
        {
            _session = MelaScale.SessionNumber;
            _impressed = false; _viewed = false; _inViewSince = -1f;
        }
        if (share > 0f && !_impressed)
        {
            _impressed = true;
            MelaScale.Impression(placementKey);
            _session = MelaScale.SessionNumber;
        }
        if (share >= viewableShare)
        {
            if (_inViewSince < 0f) _inViewSince = Time.realtimeSinceStartup;
            var dwell = Time.realtimeSinceStartup - _inViewSince;
            if (!_viewed && dwell >= viewableSeconds)
            {
                _viewed = true;
                MelaScale.Viewable(placementKey, Mathf.RoundToInt(dwell * 1000f));
            }
        }
        else _inViewSince = -1f;
    }

    public void Interact() { if (MelaScale.IsInitialized) MelaScale.Interaction(placementKey); }
    public void Click() { if (MelaScale.IsInitialized) MelaScale.Click(placementKey); }

    /// <summary>0..1 share of the object on screen this frame.</summary>
    public float VisibleShare()
    {
        if (!isActiveAndEnabled) return 0f;
        if (_rect != null && _canvas != null) return UiShare();
        var cam = targetCamera != null ? targetCamera : Camera.main;
        if (cam == null || _renderers == null || _renderers.Length == 0) return 0f;
        var any = false;
        var b = new Bounds();
        foreach (var r in _renderers)
        {
            if (r == null || !r.enabled || !r.gameObject.activeInHierarchy) continue;
            if (!any) { b = r.bounds; any = true; } else b.Encapsulate(r.bounds);
        }
        if (!any) return 0f;
        var min = b.min; var max = b.max;
        for (int i = 0; i < 8; i++)
            _corners[i] = new Vector3((i & 1) != 0 ? max.x : min.x, (i & 2) != 0 ? max.y : min.y, (i & 4) != 0 ? max.z : min.z);
        float x0 = float.MaxValue, y0 = float.MaxValue, x1 = float.MinValue, y1 = float.MinValue;
        var front = 0;
        for (int i = 0; i < 8; i++)
        {
            var v = cam.WorldToViewportPoint(_corners[i]);
            if (v.z <= cam.nearClipPlane) continue; // behind the camera
            front++;
            x0 = Mathf.Min(x0, v.x); x1 = Mathf.Max(x1, v.x);
            y0 = Mathf.Min(y0, v.y); y1 = Mathf.Max(y1, v.y);
        }
        if (front == 0) return 0f;
        var share = ClipShare(x0, y0, x1, y1);
        if (share > 0f && checkOcclusion)
        {
            RaycastHit hit;
            var to = b.center - cam.transform.position;
            if (Physics.Raycast(cam.transform.position, to.normalized, out hit, to.magnitude)
                && !hit.transform.IsChildOf(transform) && !transform.IsChildOf(hit.transform)) return 0f;
        }
        return share;
    }

    float UiShare()
    {
        var corners = new Vector3[4];
        _rect.GetWorldCorners(corners);
        var cam = _canvas.renderMode == RenderMode.ScreenSpaceOverlay ? null : (_canvas.worldCamera != null ? _canvas.worldCamera : targetCamera != null ? targetCamera : Camera.main);
        float x0 = float.MaxValue, y0 = float.MaxValue, x1 = float.MinValue, y1 = float.MinValue;
        for (int i = 0; i < 4; i++)
        {
            var p = RectTransformUtility.WorldToScreenPoint(cam, corners[i]);
            var vx = p.x / Screen.width; var vy = p.y / Screen.height;
            x0 = Mathf.Min(x0, vx); x1 = Mathf.Max(x1, vx);
            y0 = Mathf.Min(y0, vy); y1 = Mathf.Max(y1, vy);
        }
        return ClipShare(x0, y0, x1, y1);
    }

    /* Share of the viewport rect (x0,y0)-(x1,y1) that is inside 0..1, after the min-size rule. */
    float ClipShare(float x0, float y0, float x1, float y1)
    {
        var full = (x1 - x0) * (y1 - y0);
        if (!(full > 0f)) return 0f;
        var w = Mathf.Min(x1, 1f) - Mathf.Max(x0, 0f);
        var h = Mathf.Min(y1, 1f) - Mathf.Max(y0, 0f);
        if (w <= 0f || h <= 0f) return 0f;
        var onScreen = w * h;
        if (onScreen < minScreenShare) return 0f;
        return Mathf.Min(1f, onScreen / full);
    }
}
