param([switch]$Ficticio)
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
$estado = 'indisponivel'
$enumeracoes = 0
$handles = [Collections.Generic.List[IDisposable]]::new()
$paisCadastro = [Collections.Generic.List[object]]::new()
$etapa = 'inicio'
try {
    if (!$IsWindows -or $PSVersionTable.PSVersion.Major -lt 7) { throw 'plataforma' }
    Add-Type -TypeDefinition @'
using System;
using System.IO;
using System.Collections.Generic;
using System.ComponentModel;
using System.Runtime.InteropServices;
using System.Text;
using Microsoft.Win32.SafeHandles;

public static class NexusMetadata {
    [StructLayout(LayoutKind.Sequential)]
    public struct Info {
        public uint Attr, CtLow, CtHigh, AtLow, AtHigh, MtLow, MtHigh, Volume, SizeHi, SizeLo, Links, Hi, Lo;
        public ulong Id { get { return ((ulong)Hi << 32) | Lo; } }
        public string Identity { get { return Volume.ToString() + ":" + Id.ToString(); } }
    }
    [DllImport("kernel32", CharSet=CharSet.Unicode, SetLastError=true)]
    static extern SafeFileHandle CreateFileW(string p,uint access,uint share,IntPtr sa,uint mode,uint flags,IntPtr template);
    [DllImport("kernel32", SetLastError=true)]
    static extern bool GetFileInformationByHandle(SafeFileHandle h,out Info info);
    [DllImport("kernel32", CharSet=CharSet.Unicode, SetLastError=true)]
    static extern uint GetFinalPathNameByHandleW(SafeFileHandle h,StringBuilder name,uint size,uint flags);
    [DllImport("kernel32", SetLastError=true)]
    static extern bool GetFileInformationByHandleEx(SafeFileHandle h,int kind,IntPtr buffer,uint size);
    [DllImport("advapi32.dll")]
    static extern uint GetSecurityInfo(SafeFileHandle h,int type,uint flags,out IntPtr owner,
        out IntPtr group,out IntPtr dacl,out IntPtr sacl,out IntPtr descriptor);
    [DllImport("advapi32.dll")]
    static extern uint GetSecurityDescriptorLength(IntPtr descriptor);
    [DllImport("kernel32.dll")]
    static extern IntPtr LocalFree(IntPtr memory);

    public static byte[] Security(SafeFileHandle h) {
        IntPtr owner,group,dacl,sacl,sd;
        uint rc=GetSecurityInfo(h,1,5,out owner,out group,out dacl,out sacl,out sd);
        if(rc!=0) throw new Win32Exception((int)rc);
        try {
            if(owner==IntPtr.Zero || dacl==IntPtr.Zero) throw new UnauthorizedAccessException();
            var data=new byte[checked((int)GetSecurityDescriptorLength(sd))];
            Marshal.Copy(sd,data,0,data.Length);
            return data;
        } finally { LocalFree(sd); }
    }

    public static Info Inspect(SafeFileHandle h) {
        Info i;
        if (!GetFileInformationByHandle(h,out i) || i.Id==0) throw new IOException();
        return i;
    }
    public static SafeFileHandle Open(string path,uint access) {
        // OPEN_REPARSE_POINT | BACKUP_SEMANTICS. No write/delete sharing.
        var h=CreateFileW(path,access,1,IntPtr.Zero,3,0x02200000,IntPtr.Zero);
        if(h.IsInvalid) { int e=Marshal.GetLastWin32Error(); h.Dispose(); throw new Win32Exception(e); }
        try {
            var name=new StringBuilder(32768);
            uint n=GetFinalPathNameByHandleW(h,name,(uint)name.Capacity,0);
            if(n==0 || n>=name.Capacity || !String.Equals(name.ToString(),@"\\?\"+path,StringComparison.OrdinalIgnoreCase))
                throw new IOException();
            return h;
        } catch { h.Dispose(); throw; }
    }
    public static List<string> List(SafeFileHandle root,string path,HashSet<string> allowed) {
        var result=new List<string>();
        var ri=Inspect(root);
        const int size=65536;
        var buf=Marshal.AllocHGlobal(size);
        try {
            // FILE_ID_BOTH_DIR_INFO: attributes at 56, FileId at 96, UTF-16 name at 104.
            while(GetFileInformationByHandleEx(root,10,buf,size)) {
                int off=0;
                while(true) {
                    if(off<0 || off>size-104) throw new IOException();
                    int next=Marshal.ReadInt32(buf,off), len=Marshal.ReadInt32(buf,off+60);
                    if(len<=0 || len%2!=0 || len>size-off-104) throw new IOException();
                    uint attr=(uint)Marshal.ReadInt32(buf,off+56);
                    string name=Marshal.PtrToStringUni(IntPtr.Add(buf,off+104),len/2);
                    if(allowed.Contains(name) && (attr & 0x456)==0) {
                        ulong id=unchecked((ulong)Marshal.ReadInt64(buf,off+96));
                        using(var h=Open(Path.Combine(path,name),128)) {
                            var i=Inspect(h);
                            if(i.Volume!=ri.Volume || i.Id!=id) throw new IOException();
                            if((i.Attr & 0x456)==0 && i.Links==1) result.Add(name);
                        }
                    }
                    if(next==0) break;
                    if(next<104+len || next>size-off-104) throw new IOException();
                    off+=next;
                }
            }
            if(Marshal.GetLastWin32Error()!=18) throw new IOException();
        } finally { Marshal.FreeHGlobal(buf); }
        result.Sort(StringComparer.Ordinal);
        return result;
    }
}
'@
    $fixture = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../../simulacao/jarvis-f01/.dados-teste-f03/f07'))
    $base = if ($Ficticio) {
        Join-Path $fixture 'Ancora/F07'
    } else {
        $local=[Environment]::GetFolderPath([Environment+SpecialFolder]::LocalApplicationData,
            [Environment+SpecialFolderOption]::DoNotVerify)
        if (!$local -or ![IO.Path]::IsPathFullyQualified($local) -or $local.StartsWith('\\')) { throw 'perfil indisponível' }
        Join-Path $local 'Jarvis/F07'
    }
    $raiz = if ($Ficticio) { Join-Path $fixture 'nexus' } else { 'D:\Arquivos de Programas\ChatGPT\Nexus' }
    if ([IO.DriveInfo]::new([IO.Path]::GetPathRoot($base)).DriveType -ne 'Fixed') { throw 'volume indisponível' }

    function Testar-AclCadastro($handle,[bool]$dedicado,[bool]$volume) {
        $acl=[Security.AccessControl.RawSecurityDescriptor]::new([NexusMetadata]::Security($handle),0)
        $confiaveis = @([Security.Principal.WindowsIdentity]::GetCurrent().User.Value,'S-1-5-18','S-1-5-32-544')
        # TrustedInstaller owns some Windows system ancestors.
        if (!$dedicado) { $confiaveis += 'S-1-5-80-956008885-3418522649-1831038044-1853292631-2271478464' }
        if (!$acl.Owner -or $acl.Owner.Value -notin $confiaveis -or $null -eq $acl.DiscretionaryAcl) { throw 'acl' }
        # Generic write/all, WRITE_DAC, WRITE_OWNER, WRITE_ATTRIBUTES, WRITE_EA, DELETE_CHILD.
        $mascara=0x500C0150
        if (!$volume) { $mascara=$mascara -bor 0x10000 } # DELETE on the object itself.
        if ($dedicado) { $mascara=$mascara -bor 6 } # create/append/write in the dedicated object.
        foreach ($ace in $acl.DiscretionaryAcl) {
            if ($ace.AceFlags -band [Security.AccessControl.AceFlags]::InheritOnly) { continue }
            if ($ace.AceType -eq 'AccessDenied') { continue } # Ignore denies conservatively.
            if ($ace.AceType -ne 'AccessAllowed') { throw 'acl desconhecida' }
            if ($ace.SecurityIdentifier.Value -notin $confiaveis -and ($ace.AccessMask -band $mascara)) { throw 'acl' }
        }
    }
    function Abrir-Pastas([string]$path,[bool]$cadastro) {
        $cadeia = [Collections.Generic.Stack[string]]::new()
        for ($d=[IO.DirectoryInfo]::new($path); $null -ne $d; $d=$d.Parent) { $cadeia.Push($d.FullName) }
        foreach ($p in $cadeia) {
            $access = if (!$cadastro -and $p -eq $path) { 129 } else { 128 }
            if ($cadastro) { $access=$access -bor 0x20000 } # READ_CONTROL
            $h = [NexusMetadata]::Open($p,$access)
            $handles.Add($h)
            $i = [NexusMetadata]::Inspect($h)
            if (($i.Attr -band 0x410) -ne 0x10) { throw 'redirecionamento' }
            if ($cadastro) { $paisCadastro.Add(@{handle=$h; caminho=$p}) }
        }
        return $h
    }
    $estado = 'nao_autorizado'
    $etapa = 'cadastro'
    $null = Abrir-Pastas $base $true
    $arquivo = Join-Path $base 'nexus.json'
    $cfg = [NexusMetadata]::Open($arquivo,2147483648)
    $handles.Add($cfg)
    $i = [NexusMetadata]::Inspect($cfg)
    if (($i.Attr -band 0x450) -or $i.Links -ne 1 -or $i.SizeHi -or $i.SizeLo -gt 65536) { throw 'cadastro' }
    $etapa='acl-arquivo'
    Testar-AclCadastro $cfg $true $false
    for ($j=$paisCadastro.Count-1; $j -ge 0; $j--) {
        $pai=$paisCadastro[$j]
        $etapa=if ($j -eq $paisCadastro.Count-1) {'acl-pasta'} elseif ($j -eq $paisCadastro.Count-2) {'acl-pai'} else {'acl-ancestral'}
        Testar-AclCadastro $pai.handle ($pai.caminho -eq $base) ($pai.caminho -eq [IO.Path]::GetPathRoot($pai.caminho))
    }
    $etapa='conteudo'
    $stream = [IO.FileStream]::new($cfg,[IO.FileAccess]::Read)
    $handles.Add($stream)
    $bytes = [byte[]]::new($i.SizeLo)
    $stream.ReadExactly($bytes)
    $doc = [Text.Json.JsonDocument]::Parse([Text.UTF8Encoding]::new($false,$true).GetString($bytes))
    $handles.Add($doc)
    $v = $doc.RootElement
    $keys = @($v.EnumerateObject() | ForEach-Object Name | Sort-Object)
    if (($keys -join ',') -cne 'ativo,identidade,nomes,operacao,projeto,raiz,versao' -or
        $v.GetProperty('versao').GetInt32() -ne 1 -or $v.GetProperty('projeto').GetString() -cne 'Nexus' -or
        $v.GetProperty('operacao').GetString() -cne 'listar-primeiro-nivel' -or
        $v.GetProperty('raiz').GetString() -cne $raiz) { throw 'cadastro' }
    if (!$v.GetProperty('ativo').GetBoolean()) { $estado='revogado'; throw 'revogado' }
    $id=$v.GetProperty('identidade').GetString()
    if ($id -notmatch '^\d+:\d+$') { throw 'identidade' }
    $permitidos=[Collections.Generic.HashSet[string]]::new([StringComparer]::Ordinal)
    foreach ($n in $v.GetProperty('nomes').EnumerateArray()) {
        $nome=$n.GetString()
        if (!$nome -or $nome.Length -gt 255 -or $nome.IndexOfAny([IO.Path]::GetInvalidFileNameChars()) -ge 0 -or
            $nome.EndsWith('.') -or $nome.EndsWith(' ')) { throw 'nome inválido' }
        if ($nome -match '^\.|(?:credential|credencial|secret|token|password|passwd|senha|oauth|service[-_ ]?account|(?:api|private)[-_ ]?key|id_(?:rsa|ed25519|ecdsa))|\.(?:env|key|pem|pfx|p12|kdbx|jks|lnk|url|website|scf|pif|appref-ms)$') { continue }
        $null=$permitidos.Add($nome)
    }
    $estado='indisponivel'
    $etapa='identidade'
    $diretorio=Abrir-Pastas $raiz $false
    if ([NexusMetadata]::Inspect($diretorio).Identity -cne $id) { throw 'identidade' }
    $etapa='inventario'
    $enumeracoes++
    $arquivos=@(foreach ($nome in [NexusMetadata]::List($diretorio,$raiz,$permitidos)) {
        @{nome=$nome;extensao=[IO.Path]::GetExtension($nome).ToLowerInvariant()}
    })
    $resposta=@{estado='sucesso';arquivos=$arquivos}
} catch {
    # Missing/inaccessible registration denies access. An I/O fault is not a policy decision.
    if ($estado -eq 'nao_autorizado') {
        $causa=$_.Exception.GetBaseException()
        if (($causa -is [ComponentModel.Win32Exception] -and $causa.NativeErrorCode -notin @(2,3,5)) -or
            $causa -is [IO.IOException] -and $causa -isnot [IO.FileNotFoundException] -and $causa -isnot [IO.DirectoryNotFoundException]) {
            $estado='indisponivel'
        }
    }
    $resposta=@{estado=$estado}
} finally {
    for($j=$handles.Count-1;$j -ge 0;$j--) { $handles[$j].Dispose() }
}
$resposta.enumeracoes=$enumeracoes
$resposta.etapa=$etapa
[Console]::WriteLine((ConvertTo-Json -InputObject $resposta -Depth 4 -Compress))
