import React, { useState, useEffect, useCallback } from 'react';
import {
  VStack,
  FormControl,
  FormLabel,
  Switch,
  Input,
  Button,
  Divider,
  Text,
  useColorMode,
  Box,
  IconButton,
  HStack,
  useToast,
  InputGroup,
  InputRightElement,
  Spinner,
  Slider,
  SliderTrack,
  SliderFilledTrack,
  SliderThumb,
  Tooltip,
} from '@chakra-ui/react';
import { useSettings } from '../context/SettingsContext';
import { getNavbarScale } from '../utils/constants';

function SettingsPanel({ onClose, onOpenShortcuts }) {
  const { settings, toggleButtonVisibility, addCustomApp, removeCustomApp, updateGlobalZoom, updateNavbarZoom, toggleAutostart, toggleMinimizedStart, toggleDarkMode, toggleBbzChat, updateSettings, updateStatus } = useSettings();
  const { colorMode, setColorMode } = useColorMode();
  const [newAppTitle, setNewAppTitle] = useState('');
  const [newAppUrl, setNewAppUrl] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showBBBPassword, setShowBBBPassword] = useState(false);
  const [showWebuntisPassword, setShowWebuntisPassword] = useState(false);
  const [showSchulportalPassword, setShowSchulportalPassword] = useState(false);
  const [showEncryptionPassword, setShowEncryptionPassword] = useState(false);

  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [dbPath, setDbPath] = useState('');
  const [credentials, setCredentials] = useState({
    email: '',
    password: '',
    bbbPassword: '',
    webuntisEmail: '',
    webuntisPassword: '',
    schulportalEmail: '',
    schulportalPassword: '',
    schulcloudEncryptionPassword: ''
  });
  const [version, setVersion] = useState('');
  const toast = useToast();

  useEffect(() => {
    // Load version
    const loadVersion = async () => {
      try {
        const ver = await window.electron.getVersion();
        setVersion(ver);
      } catch (error) {
        console.error('Error loading version:', error);
        toast({
          title: 'Fehler beim Laden der Version',
          description: error.message,
          status: 'error',
          duration: 5000,
          isClosable: true,
        });
      }
    };
    loadVersion();

    // Load credentials
    const loadCredentials = async () => {
      setIsLoading(true);
      try {
        const emailResult = await window.electron.getCredentials({ 
          service: 'bbzcloud', 
          account: 'email' 
        });
        const passwordResult = await window.electron.getCredentials({ 
          service: 'bbzcloud', 
          account: 'password' 
        });
        const bbbPasswordResult = await window.electron.getCredentials({ 
          service: 'bbzcloud', 
          account: 'bbbPassword' 
        });
        const webuntisEmailResult = await window.electron.getCredentials({
          service: 'bbzcloud',
          account: 'webuntisEmail'
        });
        const webuntisPasswordResult = await window.electron.getCredentials({
          service: 'bbzcloud',
          account: 'webuntisPassword'
        });
        const schulportalEmailResult = await window.electron.getCredentials({
          service: 'bbzcloud',
          account: 'schulportalEmail'
        });
        const schulportalPasswordResult = await window.electron.getCredentials({
          service: 'bbzcloud',
          account: 'schulportalPassword'
        });
        const schulcloudEncryptionPasswordResult = await window.electron.getCredentials({
          service: 'bbzcloud',
          account: 'schulcloudEncryptionPassword'
        });
        // get-credentials liefert bei fehlendem Wert { success: true,
        // password: null }. Ohne das ?? '' landete null im value eines
        // kontrollierten Inputs — React warnt und schaltet das Feld auf
        // unkontrolliert um.
        const valueOf = (result) => (result?.success ? result.password : null) ?? '';

        setCredentials({
          email: valueOf(emailResult),
          password: valueOf(passwordResult),
          bbbPassword: valueOf(bbbPasswordResult),
          webuntisEmail: valueOf(webuntisEmailResult),
          webuntisPassword: valueOf(webuntisPasswordResult),
          schulportalEmail: valueOf(schulportalEmailResult),
          schulportalPassword: valueOf(schulportalPasswordResult),
          schulcloudEncryptionPassword: valueOf(schulcloudEncryptionPasswordResult)
        });
      } catch (error) {
        console.error('Error loading credentials:', error);
        toast({
          title: 'Fehler beim Laden der Zugangsdaten',
          description: error.message,
          status: 'error',
          duration: 5000,
        });
      } finally {
        setIsLoading(false);
      }
    };

    loadCredentials();
    
    // Load database path
    const loadDbPath = async () => {
      try {
        const path = await window.electron.getDatabasePath();
        setDbPath(path);
      } catch (error) {
        console.error('Error loading database path:', error);
      }
    };
    loadDbPath();

    // No need for database change listener since settings are managed by context
    return () => {};
  }, [toast]);

  const handleChangeDatabaseLocation = useCallback(async () => {
    try {
      const result = await window.electron.changeDatabaseLocation();
      if (result.success) {
        setDbPath(result.path);
        
        // Reload settings from new database location
        const settingsResult = await window.electron.getSettings();
        if (settingsResult.success && settingsResult.settings) {
          updateSettings(settingsResult.settings);
        }
        
        toast({
          title: 'Datenbank-Speicherort geändert',
          description: 'Einstellungen wurden neu geladen',
          status: 'success',
          duration: 3000,
        });
      }
    } catch (error) {
      toast({
        title: 'Fehler beim Ändern des Speicherorts',
        description: error.message,
        status: 'error',
        duration: 5000,
      });
    }
  }, [toast, updateSettings]);

  const handleSaveCredentials = async () => {
    setIsSaving(true);
    try {
      // Ein geleertes Feld MUSS den Eintrag loeschen.
      //
      // Vorher wurden leere Werte stillschweigend uebersprungen ("nur
      // nicht-leere speichern"). Wer sein Passwort im Dialog loeschte und
      // speicherte, bekam "Zugangsdaten gespeichert" — im Schluesselbund
      // stand der alte Wert aber weiter und der Auto-Login benutzte ihn.
      // Ueber die Oberflaeche gab es damit gar keinen Weg, Zugangsdaten
      // wieder loszuwerden.
      const accounts = [
        'email',
        'password',
        'bbbPassword',
        'webuntisEmail',
        'webuntisPassword',
        'schulportalEmail',
        'schulportalPassword',
        'schulcloudEncryptionPassword',
      ];

      const results = await Promise.all(
        accounts.map((account) => {
          const value = (credentials[account] || '').trim();
          return value
            ? window.electron.saveCredentials({ service: 'bbzcloud', account, password: value })
            : window.electron.deleteCredentials({ service: 'bbzcloud', account });
        })
      );

      const allSuccessful = results.every(result => result?.success);

      if (allSuccessful) {
        toast({
          title: 'Zugangsdaten gespeichert',
          status: 'success',
          duration: 3000,
        });
      } else {
        throw new Error('Einige Zugangsdaten konnten nicht gespeichert werden');
      }
    } catch (error) {
      toast({
        title: 'Fehler beim Speichern',
        description: error.message,
        status: 'error',
        duration: 5000,
      });
    } finally {
      setIsSaving(false);
    }
  };

  const handleAddCustomApp = async () => {
    if (!newAppTitle || !newAppUrl) {
      toast({
        title: 'Fehler',
        description: 'Bitte geben Sie einen Titel und eine URL ein',
        status: 'error',
        duration: 3000,
      });
      return;
    }

    let url = newAppUrl;
    if (!/^https?:\/\//i.test(url)) {
      url = 'https://' + url;
    }

    try {
      await addCustomApp({
        id: crypto.randomUUID(),
        title: newAppTitle,
        url: url,
      });

      setNewAppTitle('');
      setNewAppUrl('');

      toast({
        title: 'Erfolg',
        description: 'Benutzerdefinierte App hinzugefügt',
        status: 'success',
        duration: 3000,
      });
    } catch (error) {
      toast({
        title: 'Fehler beim Hinzufügen',
        description: error.message,
        status: 'error',
        duration: 5000,
      });
    }
  };

  const handleRemoveCustomApp = async (appId) => {
    try {
      await removeCustomApp(appId);
      toast({
        title: 'App entfernt',
        status: 'success',
        duration: 2000,
      });
    } catch (error) {
      toast({
        title: 'Fehler beim Entfernen',
        description: error.message,
        status: 'error',
        duration: 5000,
      });
    }
  };

  const handleGlobalZoomChange = (value) => {
    updateGlobalZoom(value);
  };

  const handleNavbarZoomChange = (value) => {
    updateNavbarZoom(value);
  };

  const resetZoom = () => {
    updateGlobalZoom(1.0);
    updateNavbarZoom(1.0);
  };

  if (isLoading) {
    return (
      <VStack spacing={4} align="center" justify="center" h="100%">
        <Spinner size="xl" />
        <Text>Lade Einstellungen...</Text>
      </VStack>
    );
  }

  // Ensure settings object exists to prevent errors
  if (!settings) {
    return (
      <VStack spacing={4} align="center" justify="center" h="100%">
        <Text>Fehler beim Laden der Einstellungen</Text>
        <Button onClick={onClose}>Schließen</Button>
      </VStack>
    );
  }

  // Meldet der Status etwas Erfreuliches (Update da/geladen) oder nur Betrieb?
  const isUpdateNews =
    updateStatus.includes('heruntergeladen') || updateStatus.includes('Update verfügbar');

  return (
    <VStack spacing={6} align="stretch">
      {version && (
        <Box fontSize="sm" color="gray.500" mb={2}>
          <HStack justify="space-between">
            <Text>
              <a href="https://wiki.bbz-rd-eck.com/doku.php?id=anleitungen_allgemein:bbzcloudapp" target="_blank" rel="noopener noreferrer" style={{textDecoration: 'underline'}}>
                ❓ Hilfe
              </a>
            </Text>
            <Button size="sm" onClick={() => window.electron.reloadApp()} colorScheme="gray">
              🔃 App neu laden
            </Button>
          </HStack>
        </Box>
      )}

      <Box>
        <Button 
          width="100%" 
          colorScheme="blue" 
          variant="outline"
          leftIcon={<span>⌨️</span>}
          onClick={onOpenShortcuts}
          mb={4}
        >
          Tastaturkürzel anzeigen (Ctrl+?)
        </Button>
      </Box>

      <Divider />

      {version && (
        <Box mb={4}>
          <Text fontSize="lg" fontWeight="bold" mb={4}>
            Updates
          </Text>
          <VStack align="stretch" spacing={3} p={4} borderWidth="1px" borderRadius="md">
            <HStack justify="space-between">
              <HStack spacing={2}>
                <Text fontWeight="medium">Version {version}</Text>
                {updateStatus && (updateStatus.includes('heruntergeladen') || updateStatus.includes('Update verfügbar')) && (
                  <Text color="green.500" fontSize="sm">• Update verfügbar</Text>
                )}
              </HStack>
              <a href="https://github.com/dclausen01/bbzcloud-2/" target="_blank" rel="noopener noreferrer" style={{textDecoration: 'underline'}}>
                GitHub
              </a>
            </HStack>
            
            {updateStatus && (
              <Box 
                p={3} 
                bg={isUpdateNews
                  ? (colorMode === 'light' ? 'green.50' : 'green.900')
                  : (colorMode === 'light' ? 'gray.50' : 'gray.700')}
                borderRadius="md"
              >
                <VStack align="stretch" spacing={3}>
                  <Text color={isUpdateNews
                    ? (colorMode === 'light' ? 'green.600' : 'green.200')
                    : (colorMode === 'light' ? 'gray.600' : 'gray.300')}>
                    {updateStatus}
                  </Text>
                  {/* Nur anbieten, wenn wirklich etwas heruntergeladen ist.
                      Vorher genuegte ein beliebiger Status — der Button
                      erschien auch bei "Suche nach Updates...", "Fehler beim
                      Auto-Update." und waehrend des Downloads. Ein Klick rief
                      dann quitAndInstall() ohne vorliegendes Update auf und
                      beendete die App einfach. */}
                  {updateStatus.includes('heruntergeladen') && (
                    <Button
                      colorScheme="green"
                      size="md"
                      width="100%"
                      onClick={() => window.electron.installUpdate()}
                      leftIcon={<span role="img" aria-label="update">🔄</span>}
                    >
                      Update installieren
                    </Button>
                  )}
                </VStack>
              </Box>
            )}
          </VStack>
        </Box>
      )}
      <Box>
        <Text fontSize="lg" fontWeight="bold" mb={4}>
          Allgemein
        </Text>
        <FormControl display="flex" alignItems="center" mb={4}>
          <FormLabel mb={0}>Automatisch starten</FormLabel>
          <Switch isChecked={settings.autostart} onChange={toggleAutostart} />
        </FormControl>
        <FormControl display="flex" alignItems="center" mb={4}>
          <FormLabel mb={0}>Anwendung immer minimiert starten</FormLabel>
          <Switch isChecked={settings.minimizedStart} onChange={toggleMinimizedStart} />
        </FormControl>
        <FormControl display="flex" alignItems="center">
          <FormLabel mb={0}>Dunkler Modus</FormLabel>
          <Switch 
            isChecked={settings.theme === 'dark'} 
            onChange={() => {
              toggleDarkMode();
              setColorMode(settings.theme === 'dark' ? 'light' : 'dark');
            }} 
          />
        </FormControl>
      </Box>

      <Divider />

      <Box>
        <Text fontSize="lg" fontWeight="bold" mb={4}>
          Navigationsbuttons
        </Text>
        <VStack spacing={4} align="stretch">
          {(() => {
            const buttons = Object.entries(settings.navigationButtons);
            const midpoint = Math.ceil(buttons.length / 2);
            const firstRow = buttons.slice(0, midpoint);
            const secondRow = buttons.slice(midpoint);
            
            return (
              <>
                <Box display="grid" gridTemplateColumns="repeat(2, 1fr)" gap={4}>
                  {firstRow.map(([id, config]) => (
                    <FormControl key={id}>
                      <HStack justify="space-between">
                        <FormLabel mb={0}>{config.title}</FormLabel>
                        <Switch
                          isChecked={config.visible}
                          onChange={() => toggleButtonVisibility(id)}
                        />
                      </HStack>
                    </FormControl>
                  ))}
                </Box>
                <Box display="grid" gridTemplateColumns="repeat(2, 1fr)" gap={4}>
                  {secondRow.map(([id, config]) => (
                    <FormControl key={id}>
                      <HStack justify="space-between">
                        <FormLabel mb={0}>{config.title}</FormLabel>
                        <Switch
                          isChecked={config.visible}
                          onChange={() => toggleButtonVisibility(id)}
                        />
                      </HStack>
                    </FormControl>
                  ))}
                </Box>
              </>
            );
          })()}
        </VStack>
      </Box>

      <Divider />

      <Box>
        <Text fontSize="lg" fontWeight="bold" mb={4}>
          Zoom
        </Text>
        <VStack spacing={4} align="stretch">
          <Box>
            <FormLabel mb={2}>Webseiten Zoom</FormLabel>
            <FormControl mb={2}>
              <HStack spacing={4} align="center">
                <Box flex="1">
                  <Slider
                    aria-label="Webseiten Zoom"
                    min={0.25}
                    max={4}
                    step={0.05}
                    value={settings.globalZoom}
                    onChange={handleGlobalZoomChange}
                  >
                    <SliderTrack>
                      <SliderFilledTrack />
                    </SliderTrack>
                    <Tooltip 
                      label={`${Math.round(settings.globalZoom * 100)}%`} 
                      placement="top" 
                      isOpen={true}
                    >
                      <SliderThumb />
                    </Tooltip>
                  </Slider>
                </Box>
                <Text minW="45px" textAlign="right">
                  {Math.round(settings.globalZoom * 100)}%
                </Text>
              </HStack>
            </FormControl>
          </Box>

          <Box>
            <FormLabel mb={2}>Navigationsleiste Zoom</FormLabel>
            <FormControl mb={2}>
              <HStack spacing={4} align="center">
                <Box flex="1">
                  <Slider
                    aria-label="Navigationsleiste Zoom"
                    min={0.8}
                    max={1.4}
                    step={0.05}
                    value={Math.min(Math.max(settings.navbarZoom, 0.8), 1.4)}
                    onChange={handleNavbarZoomChange}
                  >
                    <SliderTrack>
                      <SliderFilledTrack />
                    </SliderTrack>
                    <Tooltip 
                      label={`${Math.round(getNavbarScale(settings.navbarZoom) * 100)}%`} 
                      placement="top" 
                      isOpen={true}
                    >
                      <SliderThumb />
                    </Tooltip>
                  </Slider>
                </Box>
                {/* Die tatsaechlich angewandte Skalierung anzeigen, nicht den
                    rohen Einstellungswert: NavigationBar rendert mit einem
                    Abschlag, angezeigt wurden vorher 90% bei real 70%. */}
                <Text minW="45px" textAlign="right">
                  {Math.round(getNavbarScale(settings.navbarZoom) * 100)}%
                </Text>
              </HStack>
            </FormControl>
          </Box>

          <Button size="sm" onClick={resetZoom}>
            Zoom zurücksetzen
          </Button>
        </VStack>
      </Box>

      <Divider />

      <Box>
        <Text fontSize="lg" fontWeight="bold" mb={4}>
          Zugangsdaten
        </Text>
        <VStack spacing={4}>
          <FormControl>
            <FormLabel>E-Mail-Adresse</FormLabel>
            <Input
              type="email"
              value={credentials.email}
              onChange={(e) => setCredentials(prev => ({ ...prev, email: e.target.value }))}
              placeholder="beispiel@bbz-rd-eck.de"
            />
          </FormControl>

          <FormControl>
            <FormLabel>Passwort</FormLabel>
            <InputGroup>
              <Input
                type={showPassword ? 'text' : 'password'}
                value={credentials.password}
                onChange={(e) => setCredentials(prev => ({ ...prev, password: e.target.value }))}
                placeholder="Passwort"
              />
              <InputRightElement width="4.5rem">
                <Button h="1.75rem" size="sm" onClick={() => setShowPassword(!showPassword)}>
                  {showPassword ? 'Verbergen' : 'Zeigen'}
                </Button>
              </InputRightElement>
            </InputGroup>
          </FormControl>

          <FormControl>
            <FormLabel>Passwort für BigBlueButton</FormLabel>
            <InputGroup>
              <Input
                type={showBBBPassword ? 'text' : 'password'}
                value={credentials.bbbPassword}
                onChange={(e) => setCredentials(prev => ({ ...prev, bbbPassword: e.target.value }))}
                placeholder="BBB Passwort"
              />
              <InputRightElement width="4.5rem">
                <Button h="1.75rem" size="sm" onClick={() => setShowBBBPassword(!showBBBPassword)}>
                  {showBBBPassword ? 'Verbergen' : 'Zeigen'}
                </Button>
              </InputRightElement>
            </InputGroup>
          </FormControl>

          <FormControl>
            <FormLabel>WebUntis Login</FormLabel>
            <Input
              type="text"
              value={credentials.webuntisEmail}
              onChange={(e) => setCredentials(prev => ({ ...prev, webuntisEmail: e.target.value }))}
              placeholder="WebUntis Benutzername"
            />
            {credentials.email && credentials.email.endsWith('@bbz-rd-eck.de') && (
              <Text fontSize="xs" color="gray.500" mt={1}>
                Lehrkräfte: Das Kürzel wird auch für die Anmeldung in der NotenApp verwendet (zusammen mit dem normalen Passwort).
              </Text>
            )}
          </FormControl>

          <FormControl>
            <FormLabel>WebUntis Passwort</FormLabel>
            <InputGroup>
              <Input
                type={showWebuntisPassword ? 'text' : 'password'}
                value={credentials.webuntisPassword}
                onChange={(e) => setCredentials(prev => ({ ...prev, webuntisPassword: e.target.value }))}
                placeholder="WebUntis Passwort"
              />
              <InputRightElement width="4.5rem">
                <Button h="1.75rem" size="sm" onClick={() => setShowWebuntisPassword(!showWebuntisPassword)}>
                  {showWebuntisPassword ? 'Verbergen' : 'Zeigen'}
                </Button>
              </InputRightElement>
            </InputGroup>
          </FormControl>

          {/* Schulportal - only for teachers (ending with @bbz-rd-eck.de) */}
          {credentials.email && credentials.email.endsWith('@bbz-rd-eck.de') && (
            <>
              <FormControl>
                <FormLabel>Schulportal Login</FormLabel>
                <Input
                  type="text"
                  value={credentials.schulportalEmail}
                  onChange={(e) => setCredentials(prev => ({ ...prev, schulportalEmail: e.target.value }))}
                  placeholder="Schulportal Benutzername"
                />
              </FormControl>

              <FormControl>
                <FormLabel>Schulportal Passwort</FormLabel>
                <InputGroup>
                  <Input
                    type={showSchulportalPassword ? 'text' : 'password'}
                    value={credentials.schulportalPassword}
                    onChange={(e) => setCredentials(prev => ({ ...prev, schulportalPassword: e.target.value }))}
                    placeholder="Schulportal Passwort"
                  />
                  <InputRightElement width="4.5rem">
                    <Button h="1.75rem" size="sm" onClick={() => setShowSchulportalPassword(!showSchulportalPassword)}>
                      {showSchulportalPassword ? 'Verbergen' : 'Zeigen'}
                    </Button>
                  </InputRightElement>
                </InputGroup>
              </FormControl>
            </>
          )}

          {/* schul.cloud / BBZ Chat Verschlüsselungskennwort */}
          <FormControl>
            <FormLabel>schul.cloud / BBZ Chat Verschlüsselungskennwort</FormLabel>
            <InputGroup>
              <Input
                type={showEncryptionPassword ? 'text' : 'password'}
                value={credentials.schulcloudEncryptionPassword}
                onChange={(e) => setCredentials(prev => ({ ...prev, schulcloudEncryptionPassword: e.target.value }))}
                placeholder="Verschlüsselungskennwort"
              />
              <InputRightElement width="4.5rem">
                <Button h="1.75rem" size="sm" onClick={() => setShowEncryptionPassword(!showEncryptionPassword)}>
                  {showEncryptionPassword ? 'Verbergen' : 'Zeigen'}
                </Button>
              </InputRightElement>
            </InputGroup>
          </FormControl>

          <Button 
            colorScheme="blue" 
            onClick={handleSaveCredentials}
            isLoading={isSaving}
            loadingText="Speichere..."
          >
            Zugangsdaten speichern
          </Button>
        </VStack>
      </Box>

      <Divider />

      <Box>
        <Text fontSize="lg" fontWeight="bold" mb={4}>
          Benutzerdefinierte Apps
        </Text>
        <VStack spacing={4} align="stretch">
          {settings.customApps?.map((app) => (
            <HStack key={app.id} justify="space-between">
              <Text>{app.title}</Text>
              <IconButton
                aria-label="App entfernen"
                icon={<span>🗑️</span>}
                size="sm"
                onClick={() => handleRemoveCustomApp(app.id)}
              />
            </HStack>
          ))}

          <FormControl>
            <FormLabel>Neuer App-Titel</FormLabel>
            <Input
              value={newAppTitle}
              onChange={(e) => setNewAppTitle(e.target.value)}
              placeholder="App-Titel eingeben"
            />
          </FormControl>

          <FormControl>
            <FormLabel>Neue App-URL</FormLabel>
            <Input
              value={newAppUrl}
              onChange={(e) => setNewAppUrl(e.target.value)}
              placeholder="App-URL eingeben"
            />
          </FormControl>

          <Button onClick={handleAddCustomApp} colorScheme="blue">
            Benutzerdefinierte App hinzufügen
          </Button>
        </VStack>
      </Box>

      <Divider />

      <Box>
        <Text fontSize="lg" fontWeight="bold" mb={4}>
          Datenbank-Einstellungen
        </Text>
        <VStack spacing={4} align="stretch">
          <FormControl>
            <FormLabel>Aktueller Speicherort</FormLabel>
            <Input value={dbPath} isReadOnly />
          </FormControl>

          <Button onClick={handleChangeDatabaseLocation}>
            Speicherort ändern
          </Button>

        </VStack>
      </Box>

      <Divider />

      <Box>
        <Text fontSize="lg" fontWeight="bold" mb={4}>
          Feedback / Problem melden
        </Text>
        <VStack spacing={4} align="stretch">
          <FormControl>
            <FormLabel>Titel</FormLabel>
            <Input
              placeholder="Kurze Beschreibung des Problems oder Feedback"
              id="feedback-title"
            />
          </FormControl>

          <FormControl>
            <FormLabel>Beschreibung</FormLabel>
            <Input
              as="textarea"
              placeholder="Detaillierte Beschreibung..."
              minHeight="100px"
              id="feedback-body"
            />
          </FormControl>

          <Button
            colorScheme="blue"
            onClick={async () => {
              const title = document.getElementById('feedback-title').value;
              const body = document.getElementById('feedback-body').value;
              
              if (!title || !body) {
                toast({
                  title: 'Fehler',
                  description: 'Bitte füllen Sie alle Felder aus',
                  status: 'error',
                  duration: 3000,
                });
                return;
              }

              try {
                const result = await window.electron.createGithubIssue({ title, body });
                if (result.success) {
                  toast({
                    title: 'Email-Client geöffnet',
                    description: 'Bitte senden Sie die vorbereitete Email ab, um Ihr Feedback zu übermitteln.',
                    status: 'success',
                    duration: 5000,
                  });
                  // Clear form
                  document.getElementById('feedback-title').value = '';
                  document.getElementById('feedback-body').value = '';
                } else {
                  throw new Error(result.error);
                }
              } catch (error) {
                toast({
                  title: 'Fehler beim Senden',
                  description: error.message,
                  status: 'error',
                  duration: 5000,
                });
              }
            }}
          >
            Feedback senden
          </Button>
        </VStack>
      </Box>

      <Divider />

      <Box>
        <Text fontSize="lg" fontWeight="bold" mb={4}>
          schul.cloud / BBZ Chat
        </Text>
        <FormControl display="flex" alignItems="center" mb={2}>
          <FormLabel mb={0}>BBZ Chat verwenden</FormLabel>
          <Switch 
            isChecked={settings.useBbzChat} 
            onChange={toggleBbzChat}
          />
        </FormControl>
        <Text fontSize="sm" color="gray.500">
          {settings.useBbzChat 
            ? 'Es wird chat.bbz-rd-eck.com geladen' 
            : 'Es wird app.schul.cloud geladen'}
        </Text>
      </Box>

      <Button onClick={onClose} mt={4}>
        Schließen
      </Button>
    </VStack>
  );
}

export default SettingsPanel;
