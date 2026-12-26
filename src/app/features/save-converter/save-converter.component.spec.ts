import { TestBed } from '@angular/core/testing';
import { SaveConverterComponent } from './save-converter.component';
import { SaveConverterService } from './save-converter.service';
import {
  ConvertSaveResponse,
  GTA3MAP_URL,
  GTASAMAP_URL,
  SaveSourceInspection
} from './save-converter.model';

describe('SaveConverterComponent', () => {
  let serviceSpy: jasmine.SpyObj<SaveConverterService>;

  beforeEach(async () => {
    serviceSpy = jasmine.createSpyObj<SaveConverterService>(
      'SaveConverterService',
      [
        'pickSaveFile',
        'inspectFile',
        'convertSaves',
        'showItemInFolder',
        'openJeanRopkeMap',
        'openGtaSaMap',
        'getPathForDroppedFile'
      ],
      { isDesktopSupported: true }
    );

    await TestBed.configureTestingModule({
      imports: [SaveConverterComponent],
      providers: [{ provide: SaveConverterService, useValue: serviceSpy }]
    }).compileComponents();
  });

  it('deve criar o componente e inspecionar imagem .ps2 selecionando slots compatíveis por padrão', async () => {
    const mockInspection: SaveSourceInspection = {
      ok: true,
      sourcePath: 'C:\\Saves\\Mcd001.ps2',
      sourceDir: 'C:\\Saves',
      sourceFileName: 'Mcd001.ps2',
      sourceKind: 'ps2-mc',
      slots: [
        {
          id: 'BASLUS-20062GTA30000::2 \'THE EXCHANGE\'',
          gameKey: 'gta3',
          gameTitle: 'Grand Theft Auto III',
          jeanRopkeUrl: GTA3MAP_URL,
          slot: 2,
          folderName: 'BASLUS-20062GTA30000',
          region: 'NTSC-U',
          originalName: "2 'THE EXCHANGE'",
          targetFileName: 'GTA3sf2.b',
          sizeBytes: 201756,
          versionIdHex: '0x00031401',
          status: 'ready-ps2',
          statusMessage: 'Pronto para conversão GTA III.',
          canConvert: true,
          selectedByDefault: true,
          targetExists: false,
          sameAsSource: false
        },
        {
          id: 'BASLUS-20946::6  Military Service.b',
          gameKey: 'gtasa',
          gameTitle: 'Grand Theft Auto: San Andreas',
          jeanRopkeUrl: GTASAMAP_URL,
          slot: 6,
          folderName: 'BASLUS-20946',
          region: 'NTSC-U',
          originalName: '6  Military Service.b',
          targetFileName: 'GTASAsf6.b',
          sizeBytes: 202752,
          versionIdHex: '0x641DDC4C',
          status: 'ready-ps2-ntscu',
          statusMessage: 'Pronto para conversão.',
          canConvert: true,
          selectedByDefault: true,
          targetExists: false,
          sameAsSource: false
        }
      ]
    };

    serviceSpy.pickSaveFile.and.resolveTo('C:\\Saves\\Mcd001.ps2');
    serviceSpy.inspectFile.and.resolveTo(mockInspection);

    const fixture = TestBed.createComponent(SaveConverterComponent);
    const component = fixture.componentInstance;

    await component.selectFile();
    fixture.detectChanges();

    expect(component.selectedSlotIds()).toEqual([
      "BASLUS-20062GTA30000::2 'THE EXCHANGE'",
      'BASLUS-20946::6  Military Service.b'
    ]);
    expect(fixture.nativeElement.textContent).toContain('GTA III');
    expect(fixture.nativeElement.textContent).toContain('GTA3sf2.b');
    expect(fixture.nativeElement.textContent).toContain('GTASAsf6.b');
  });

  it('deve exibir resultado após converter saves selecionados e abrir mapa correto', async () => {
    const mockInspection: SaveSourceInspection = {
      ok: true,
      sourcePath: 'C:\\Saves\\Mcd001.ps2',
      sourceDir: 'C:\\Saves',
      sourceFileName: 'Mcd001.ps2',
      sourceKind: 'ps2-mc',
      slots: [
        {
          id: 'slot2',
          gameKey: 'gta3',
          gameTitle: 'Grand Theft Auto III',
          jeanRopkeUrl: GTA3MAP_URL,
          slot: 2,
          folderName: 'BASLUS-20062GTA30000',
          region: 'NTSC-U',
          originalName: "2 'THE EXCHANGE'",
          targetFileName: 'GTA3sf2.b',
          sizeBytes: 201756,
          versionIdHex: '0x00031401',
          status: 'ready-ps2',
          statusMessage: 'Pronto.',
          canConvert: true,
          selectedByDefault: true,
          targetExists: false,
          sameAsSource: false
        }
      ]
    };

    const mockResponse: ConvertSaveResponse = {
      ok: true,
      sourceDir: 'C:\\Saves',
      results: [
        {
          id: 'slot2',
          gameKey: 'gta3',
          gameTitle: 'Grand Theft Auto III',
          jeanRopkeUrl: GTA3MAP_URL,
          slot: 2,
          originalName: "2 'THE EXCHANGE'",
          outputFileName: 'GTA3sf2.b',
          outputPath: 'C:\\Saves\\GTA3sf2.b',
          ok: true,
          alreadyPcFormat: false,
          overwritten: false,
          usedSuffix: false,
          message: 'Convertido com sucesso.'
        }
      ]
    };

    serviceSpy.inspectFile.and.resolveTo(mockInspection);
    serviceSpy.convertSaves.and.resolveTo(mockResponse);

    const fixture = TestBed.createComponent(SaveConverterComponent);
    const component = fixture.componentInstance;

    await component.loadAndInspectPath('C:\\Saves\\Mcd001.ps2');
    await component.convertSelected();
    await component.openJeanRopkeMap(mockResponse.results[0].jeanRopkeUrl);
    fixture.detectChanges();

    expect(serviceSpy.convertSaves).toHaveBeenCalledWith({
      sourcePath: 'C:\\Saves\\Mcd001.ps2',
      selectedSlotIds: ['slot2'],
      overwriteExisting: false,
      overrideSlotForStandalone: undefined
    });
    expect(serviceSpy.openJeanRopkeMap).toHaveBeenCalledWith(GTA3MAP_URL);
    expect(fixture.nativeElement.textContent).toContain('C:\\Saves\\GTA3sf2.b');
  });
});
