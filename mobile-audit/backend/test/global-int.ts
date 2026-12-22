// Corre en el proceso real de jest: así los procesos hijos (aws CLI) ven el perfil de AWS.
export default function () {
  process.env.AWS_PROFILE = process.env.AWS_PROFILE || 'mobile-audit';
}
