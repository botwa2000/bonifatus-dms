// BoniDMS's link to Windows Hello (fingerprint, face or PIN). Built by scripts/build-hello.js.
//
// The vault key is wrapped with a key derived from a Windows Hello signature. The private key of
// that signature lives in the PC's TPM and signs only after Windows has checked the person, so the
// wrapped key can be opened only on this PC and only with their fingerprint, face or PIN.
//
//   BoniDMSHello.exe status              -> "available" or "unavailable <reason>"
//   BoniDMSHello.exe create <name>       -> "ok", "cancelled" or "error <status>"
//   BoniDMSHello.exe sign <name>         -> reads a base64 challenge from stdin, writes "ok <base64 signature>"
//   BoniDMSHello.exe delete <name>       -> "ok"
//
// Optional last argument: the window handle of BoniDMS, so the Windows prompt comes to the front.
using System;
using System.Runtime.InteropServices;
using System.Runtime.InteropServices.WindowsRuntime;
using System.Threading.Tasks;
using Windows.Security.Credentials;
using Windows.Security.Credentials.UI;

static class Program
{
    [DllImport("user32.dll")] static extern IntPtr FindWindow(string cls, string title);
    [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr h);
    [DllImport("user32.dll")] static extern bool AllowSetForegroundWindow(int pid);

    // Windows shows the prompt of a background process behind other windows; bring it forward.
    static T Wait<T>(Task<T> task)
    {
        while (!task.Wait(150))
        {
            IntPtr h = FindWindow("Credential Dialog Xaml Host", null);
            if (h != IntPtr.Zero) SetForegroundWindow(h);
        }
        return task.Result;
    }

    static int Main(string[] args)
    {
        try
        {
            string cmd = args.Length > 0 ? args[0] : "";
            if (cmd == "status")
            {
                if (!Wait(KeyCredentialManager.IsSupportedAsync().AsTask())) { Console.WriteLine("unavailable not-set-up"); return 0; }
                UserConsentVerifierAvailability a = Wait(UserConsentVerifier.CheckAvailabilityAsync().AsTask());
                Console.WriteLine(a == UserConsentVerifierAvailability.Available ? "available" : "unavailable " + a);
                return 0;
            }
            if (args.Length < 2 || args[1].Length == 0 || args[1].Length > 100) { Console.WriteLine("error usage"); return 2; }
            string name = args[1];
            if (cmd == "create")
            {
                KeyCredentialRetrievalResult r = Wait(KeyCredentialManager.RequestCreateAsync(name, KeyCredentialCreationOption.ReplaceExisting).AsTask());
                Console.WriteLine(Answer(r.Status));
                return 0;
            }
            if (cmd == "sign")
            {
                byte[] challenge = Convert.FromBase64String(Console.In.ReadLine() ?? "");
                if (challenge.Length < 16 || challenge.Length > 1024) { Console.WriteLine("error challenge"); return 2; }
                KeyCredentialRetrievalResult r = Wait(KeyCredentialManager.OpenAsync(name).AsTask());
                if (r.Status != KeyCredentialStatus.Success) { Console.WriteLine(Answer(r.Status)); return 0; }
                KeyCredentialOperationResult s = Wait(r.Credential.RequestSignAsync(challenge.AsBuffer()).AsTask());
                if (s.Status != KeyCredentialStatus.Success) { Console.WriteLine(Answer(s.Status)); return 0; }
                Console.WriteLine("ok " + Convert.ToBase64String(s.Result.ToArray()));
                return 0;
            }
            if (cmd == "delete")
            {
                KeyCredentialManager.DeleteAsync(name).AsTask().Wait();
                Console.WriteLine("ok");
                return 0;
            }
            Console.WriteLine("error usage");
            return 2;
        }
        catch (Exception e)
        {
            Console.WriteLine("error " + e.GetType().Name);
            return 1;
        }
    }

    static string Answer(KeyCredentialStatus s)
    {
        if (s == KeyCredentialStatus.Success) return "ok";
        if (s == KeyCredentialStatus.UserCanceled) return "cancelled";
        if (s == KeyCredentialStatus.NotFound) return "missing";
        return "error " + s;
    }
}
