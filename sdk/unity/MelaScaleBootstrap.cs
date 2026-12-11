// Mela Scale setup without code: add this component to an object in your first scene, paste the
// endpoint and API key from Mela Scale (Settings → API keys), and press Play. It survives scene
// loads, starts a session, and ends it when the game quits.
using UnityEngine;

[DisallowMultipleComponent]
[AddComponentMenu("Mela Scale/Mela Scale Bootstrap")]
public class MelaScaleBootstrap : MonoBehaviour
{
    [Tooltip("https://<project>.supabase.co/functions/v1/ingest")]
    public string endpoint = "";
    [Tooltip("msk_… key for this game")]
    public string apiKey = "";
    [Tooltip("Leave empty to detect: mobile, webgl, pc or console")]
    public string platform = "";
    [Tooltip("na, emea, apac or latam")]
    public string region = "emea";
    [Tooltip("Log each batch and check the key on start")]
    public bool debug;

    static MelaScaleBootstrap _instance;

    void Awake()
    {
        if (_instance != null && _instance != this) { Destroy(gameObject); return; }
        _instance = this;
        DontDestroyOnLoad(gameObject);
        MelaScale.Debug = debug;
        MelaScale.Init(endpoint, apiKey, platform, region);
        if (!MelaScale.IsInitialized) return;
        MelaScale.SessionStart();
        if (debug) MelaScale.Verify();
    }
}
